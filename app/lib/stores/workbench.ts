import type { RestEndpointMethodTypes } from '@octokit/rest';
import Cookies from 'js-cookie';
import { atom, map, type MapStore, type ReadableAtom, type WritableAtom } from 'nanostores';
import { EditorStore } from './editor';
import { FilesStore, type FileMap } from './files';
import { PreviewsStore } from './previews';
import { TerminalStore } from './terminal';
import type { EditorDocument, ScrollPosition } from '~/components/editor/codemirror/CodeMirrorEditor';
import { description } from '~/lib/persistence';
import { ActionRunner } from '~/lib/runtime/action-runner';
import type { ActionCallbackData, ArtifactCallbackData } from '~/lib/runtime/message-parser';
import { webcontainer, webcontainerContext } from '~/lib/webcontainer';
import type { ActionAlert, BoltAction, DeployAlert, SupabaseAlert } from '~/types/actions';
import type { ITerminal } from '~/types/terminal';
import { extractRelativePath } from '~/utils/diff';
import { createScopedLogger } from '~/utils/logger';
import { path } from '~/utils/path';
import { unreachable } from '~/utils/unreachable';

const logger = createScopedLogger('WorkbenchStore');

export interface ArtifactState {
  id: string;
  title: string;
  type?: string;
  closed: boolean;
  runner: ActionRunner;
}

export type ArtifactUpdateState = Pick<ArtifactState, 'title' | 'closed'>;

export interface RunActionOptions {
  /**
   * When false, file actions do not steal focus from the current editor tab.
   * Used while replaying chat history, where selecting every file would make
   * the editor visibly cycle through the project.
   */
  autoSelectFile?: boolean;
}

type Artifacts = MapStore<Record<string, ArtifactState>>;

export type WorkbenchViewType = 'code' | 'diff' | 'preview';

export class WorkbenchStore {
  #previewsStore = new PreviewsStore(webcontainer);
  #filesStore = new FilesStore(webcontainer);
  #editorStore = new EditorStore(this.#filesStore);
  #terminalStore = new TerminalStore(webcontainer);

  #reloadedMessages = new Set<string>();

  /**
   * File actions the model emitted without a path. They cannot be written, and the streaming
   * sampler re-invokes the same action on an interval, so they are only reported once.
   */
  #skippedFileActions = new WeakSet<BoltAction>();

  artifacts: Artifacts = import.meta.hot?.data.artifacts ?? map({});

  showWorkbench: WritableAtom<boolean> = import.meta.hot?.data.showWorkbench ?? atom(true);
  projectGeneration: WritableAtom<number> = import.meta.hot?.data.projectGeneration ?? atom(0);
  currentView: WritableAtom<WorkbenchViewType> = import.meta.hot?.data.currentView ?? atom('code');
  userSelectedView: WritableAtom<WorkbenchViewType | undefined> =
    import.meta.hot?.data.userSelectedView ?? atom<WorkbenchViewType | undefined>(undefined);
  unsavedFiles: WritableAtom<Set<string>> = import.meta.hot?.data.unsavedFiles ?? atom(new Set<string>());
  actionAlert: WritableAtom<ActionAlert | undefined> =
    import.meta.hot?.data.actionAlert ?? atom<ActionAlert | undefined>(undefined);
  supabaseAlert: WritableAtom<SupabaseAlert | undefined> =
    import.meta.hot?.data.supabaseAlert ?? atom<SupabaseAlert | undefined>(undefined);
  deployAlert: WritableAtom<DeployAlert | undefined> =
    import.meta.hot?.data.deployAlert ?? atom<DeployAlert | undefined>(undefined);
  modifiedFiles = new Set<string>();
  artifactIdList: string[] = [];
  #globalExecutionQueue = Promise.resolve();
  #fileActionQueue = Promise.resolve();
  #actionGeneration = 0;
  #inFlightActionTasks = new Set<Promise<void>>();
  #pendingStreamActions = new Map<
    string,
    { data: ActionCallbackData; generation: number; timer: ReturnType<typeof setTimeout> }
  >();
  constructor() {
    if (import.meta.hot) {
      import.meta.hot.data.artifacts = this.artifacts;
      import.meta.hot.data.unsavedFiles = this.unsavedFiles;
      import.meta.hot.data.showWorkbench = this.showWorkbench;
      import.meta.hot.data.projectGeneration = this.projectGeneration;
      import.meta.hot.data.currentView = this.currentView;
      import.meta.hot.data.userSelectedView = this.userSelectedView;
      import.meta.hot.data.actionAlert = this.actionAlert;
      import.meta.hot.data.supabaseAlert = this.supabaseAlert;
      import.meta.hot.data.deployAlert = this.deployAlert;

      // Ensure binary files are properly preserved across hot reloads
      const filesMap = this.files.get();

      for (const [path, dirent] of Object.entries(filesMap)) {
        if (dirent?.type === 'file' && dirent.isBinary && dirent.content) {
          // Make sure binary content is preserved
          this.files.setKey(path, { ...dirent });
        }
      }
    }
  }

  addToExecutionQueue(callback: () => Promise<void>) {
    const queuedAction = this.#globalExecutionQueue
      .then(() => callback())
      .catch((error) => {
        logger.error('Queued action failed', error);
      });

    this.#globalExecutionQueue = queuedAction;

    return queuedAction;
  }

  /** Serialize an awaited project mutation with model actions and project resets. */
  queueProjectMutation<T>(callback: () => Promise<T>): Promise<T> {
    const operation = this.#globalExecutionQueue.then(callback);
    this.#globalExecutionQueue = operation.then(
      () => undefined,
      () => undefined,
    );

    return operation;
  }

  waitForExecutionQueue() {
    return this.#waitForAllActions();
  }

  async #waitForAllActions() {
    while (true) {
      await this.#globalExecutionQueue;
      this.#flushPendingStreamActions();

      const inFlightActions = [...this.#inFlightActionTasks];

      if (inFlightActions.length > 0) {
        await Promise.allSettled(inFlightActions);
        continue;
      }

      if (this.#pendingStreamActions.size === 0) {
        return;
      }
    }
  }

  #flushPendingStreamActions() {
    for (const [actionId, pending] of this.#pendingStreamActions) {
      clearTimeout(pending.timer);
      this.#pendingStreamActions.delete(actionId);

      if (pending.generation === this.#actionGeneration) {
        void this.#trackAction(pending.data, true, pending.generation).catch((error) => {
          logger.error('Streamed action failed', error);
        });
      }
    }
  }

  async waitForFileActions() {
    while (true) {
      const queuedFiles = this.#fileActionQueue;
      await queuedFiles;

      if (queuedFiles === this.#fileActionQueue) {
        return;
      }
    }
  }

  get previews() {
    return this.#previewsStore.previews;
  }

  get files() {
    return this.#filesStore.files;
  }

  get currentDocument(): ReadableAtom<EditorDocument | undefined> {
    return this.#editorStore.currentDocument;
  }

  get selectedFile(): ReadableAtom<string | undefined> {
    return this.#editorStore.selectedFile;
  }

  get firstArtifact(): ArtifactState | undefined {
    return this.#getArtifact(this.artifactIdList[0]);
  }

  get filesCount(): number {
    return this.#filesStore.filesCount;
  }

  get showTerminal() {
    return this.#terminalStore.showTerminal;
  }
  get boltTerminal() {
    return this.#terminalStore.boltTerminal;
  }
  get alert() {
    return this.actionAlert;
  }
  clearAlert() {
    this.actionAlert.set(undefined);
  }

  get SupabaseAlert() {
    return this.supabaseAlert;
  }

  clearSupabaseAlert() {
    this.supabaseAlert.set(undefined);
  }

  get DeployAlert() {
    return this.deployAlert;
  }

  clearDeployAlert() {
    this.deployAlert.set(undefined);
  }

  /**
   * Drops the workbench and the container contents of the chat being left behind.
   *
   * The messages, the artifacts and the files on disk all describe one chat, so
   * a switch has to clear them together. Awaited by the caller so the incoming
   * chat only starts writing once the outgoing project is gone.
   */
  async resetWorkbench(isCurrent: () => boolean = () => true) {
    if (!isCurrent()) {
      return;
    }

    /*
     * Invalidate streamed callbacks immediately, then let any filesystem work
     * already in progress finish before clearing the container.
     */
    this.#actionGeneration++;
    this.projectGeneration.set(this.projectGeneration.get() + 1);

    for (const pending of this.#pendingStreamActions.values()) {
      clearTimeout(pending.timer);
    }

    this.#pendingStreamActions.clear();

    const outgoingArtifacts = Object.values(this.artifacts.get());
    const outgoingExecution = this.boltTerminal.executionState.get();

    for (const artifact of outgoingArtifacts) {
      artifact.runner.abortAllActions();
    }

    /*
     * Capture and interrupt the outgoing command before awaiting the queue.
     * A later command must never be stopped by a delayed reset.
     */
    const stopped = outgoingExecution?.active ? this.boltTerminal.stop(outgoingExecution.sessionId) : Promise.resolve();

    await Promise.all([this.waitForExecutionQueue(), stopped]);

    if (!isCurrent()) {
      return;
    }

    this.#previewsStore.reset();

    this.artifacts.set({});
    this.artifactIdList = [];
    this.showWorkbench.set(true);
    this.currentView.set('code');
    this.userSelectedView.set(undefined);
    this.unsavedFiles.set(new Set<string>());
    this.setSelectedFile(undefined);
    this.#editorStore.setDocuments({});
    this.clearAlert();
    this.clearSupabaseAlert();
    this.clearDeployAlert();
    this.#reloadedMessages.clear();

    // A fresh container cannot have any outgoing project files to clear.
    await this.#filesStore.reset({ clearContainer: webcontainerContext.loaded, skipUnusedWorkspace: true });
  }

  toggleTerminal(value?: boolean) {
    this.#terminalStore.toggleTerminal(value);
  }

  writeToBoltTerminal(data: string) {
    this.#terminalStore.writeToBoltTerminal(data);
  }

  attachTerminal(terminal: ITerminal, terminalName?: string) {
    this.#terminalStore.attachTerminal(terminal, terminalName);
  }
  attachBoltTerminal(terminal: ITerminal) {
    this.#terminalStore.attachBoltTerminal(terminal);
  }

  detachTerminal(terminal: ITerminal) {
    this.#terminalStore.detachTerminal(terminal);
  }

  onTerminalResize(cols: number, rows: number) {
    this.#terminalStore.onTerminalResize(cols, rows);
  }

  setDocuments(files: FileMap) {
    this.#editorStore.setDocuments(files);

    if (this.currentDocument.get() === undefined) {
      // we find the first file and select it
      for (const [filePath, dirent] of Object.entries(files)) {
        if (dirent?.type === 'file') {
          this.setSelectedFile(filePath);
          break;
        }
      }
    }
  }

  /**
   * Apply a replayed history as one filesystem batch.
   *
   * File actions are collapsed to their final content and mounted together, so
   * loading an imported folder or a chat without a snapshot no longer writes
   * and renders every file one at a time. Non-file actions still run afterwards
   * in their original order.
   */
  restoreHistoryActions(actions: ActionCallbackData[]) {
    if (actions.length === 0) {
      return Promise.resolve();
    }

    const generation = this.#actionGeneration;

    return this.queueProjectMutation(async () => {
      if (generation !== this.#actionGeneration) {
        return;
      }

      const wc = await webcontainer;
      const files = new Map<string, { path: string; content: string; isBinary: boolean }>();

      for (const data of actions) {
        if (data.action.type !== 'file' || !data.action.filePath) {
          continue;
        }

        const fullPath = path.isAbsolute(data.action.filePath)
          ? path.normalize(data.action.filePath)
          : path.join(wc.workdir, data.action.filePath);

        const relativePath = path.relative(wc.workdir, fullPath);

        if (relativePath === '..' || relativePath.startsWith('../') || path.isAbsolute(relativePath)) {
          throw new Error(`Cannot update file outside the project directory: ${data.action.filePath}`);
        }

        files.set(fullPath, {
          path: fullPath,
          content: data.action.content,
          isBinary: false,
        });
      }

      if (files.size > 0) {
        await this.#filesStore.restoreFiles([...files.values()]);
      }

      const completedByArtifact = new Map<string, string[]>();

      for (const data of actions) {
        if (data.action.type !== 'file') {
          continue;
        }

        const actionIds = completedByArtifact.get(data.artifactId);

        if (actionIds) {
          actionIds.push(data.actionId);
        } else {
          completedByArtifact.set(data.artifactId, [data.actionId]);
        }
      }

      for (const [artifactId, actionIds] of completedByArtifact) {
        this.#getArtifact(artifactId)?.runner.markActionsComplete(actionIds);
      }

      for (const data of actions) {
        if (data.action.type !== 'file') {
          await this.#trackAction(data, false, generation);
        }
      }
    });
  }

  setShowWorkbench(show: boolean) {
    this.showWorkbench.set(show);
  }

  /**
   * Select a workbench view tab. When `userInitiated` is true, the choice is
   * remembered so that automatic view switches (e.g. preview becoming available)
   * don't override the user's explicit preference.
   */
  selectWorkbenchView(view: WorkbenchViewType, options?: { userInitiated?: boolean }) {
    if (options?.userInitiated) {
      this.userSelectedView.set(view);
    }

    this.currentView.set(view);
  }

  setCurrentDocumentContent(newContent: string) {
    const filePath = this.currentDocument.get()?.filePath;

    if (!filePath) {
      return;
    }

    const originalContent = this.#filesStore.getFile(filePath)?.content;
    const unsavedChanges = originalContent !== undefined && originalContent !== newContent;

    this.#editorStore.updateFile(filePath, newContent);

    const currentDocument = this.currentDocument.get();

    if (currentDocument) {
      const previousUnsavedFiles = this.unsavedFiles.get();

      if (unsavedChanges && previousUnsavedFiles.has(currentDocument.filePath)) {
        return;
      }

      const newUnsavedFiles = new Set(previousUnsavedFiles);

      if (unsavedChanges) {
        newUnsavedFiles.add(currentDocument.filePath);
      } else {
        newUnsavedFiles.delete(currentDocument.filePath);
      }

      this.unsavedFiles.set(newUnsavedFiles);
    }
  }

  setCurrentDocumentScrollPosition(position: ScrollPosition) {
    const editorDocument = this.currentDocument.get();

    if (!editorDocument) {
      return;
    }

    const { filePath } = editorDocument;

    this.#editorStore.updateScrollPosition(filePath, position);
  }

  setSelectedFile(filePath: string | undefined) {
    this.#editorStore.setSelectedFile(filePath);
  }

  async saveFile(filePath: string) {
    const documents = this.#editorStore.documents.get();
    const document = documents[filePath];

    if (document === undefined) {
      return;
    }

    /*
     * For scoped locks, we would need to implement diff checking here
     * to determine if the user is modifying existing code or just adding new code
     * This is a more complex feature that would be implemented in a future update
     */

    await this.#filesStore.saveFile(filePath, document.value);

    const newUnsavedFiles = new Set(this.unsavedFiles.get());
    newUnsavedFiles.delete(filePath);

    this.unsavedFiles.set(newUnsavedFiles);
  }

  /** Persist a complete UTF-8 file body while preserving FilesStore change history. */
  async saveFileContent(filePath: string, content: string) {
    const file = this.#filesStore.getFile(filePath);

    if (!file) {
      return this.createFile(filePath, content);
    }

    if (file.isBinary) {
      throw new Error(`Cannot write text content to a binary file: ${filePath}`);
    }

    if (this.isFileLocked(filePath).locked) {
      throw new Error(`Cannot write a locked file: ${filePath}`);
    }

    this.#editorStore.updateFile(filePath, content);
    await this.#filesStore.saveFile(filePath, content);

    const newUnsavedFiles = new Set(this.unsavedFiles.get());
    newUnsavedFiles.delete(filePath);
    this.unsavedFiles.set(newUnsavedFiles);

    return true;
  }

  async saveCurrentDocument() {
    const currentDocument = this.currentDocument.get();

    if (currentDocument === undefined) {
      return;
    }

    await this.saveFile(currentDocument.filePath);
  }

  resetCurrentDocument() {
    const currentDocument = this.currentDocument.get();

    if (currentDocument === undefined) {
      return;
    }

    const { filePath } = currentDocument;
    const file = this.#filesStore.getFile(filePath);

    if (!file) {
      return;
    }

    this.setCurrentDocumentContent(file.content);
  }

  async saveAllFiles() {
    for (const filePath of this.unsavedFiles.get()) {
      await this.saveFile(filePath);
    }
  }

  getFileModifcations() {
    return this.#filesStore.getFileModifications();
  }

  getModifiedFiles() {
    return this.#filesStore.getModifiedFiles();
  }

  resetAllFileModifications() {
    this.#filesStore.resetFileModifications();
  }

  /**
   * Lock a file to prevent edits
   * @param filePath Path to the file to lock
   * @returns True if the file was successfully locked
   */
  lockFile(filePath: string) {
    return this.#filesStore.lockFile(filePath);
  }

  /**
   * Lock a folder and all its contents to prevent edits
   * @param folderPath Path to the folder to lock
   * @returns True if the folder was successfully locked
   */
  lockFolder(folderPath: string) {
    return this.#filesStore.lockFolder(folderPath);
  }

  /**
   * Unlock a file to allow edits
   * @param filePath Path to the file to unlock
   * @returns True if the file was successfully unlocked
   */
  unlockFile(filePath: string) {
    return this.#filesStore.unlockFile(filePath);
  }

  /**
   * Unlock a folder and all its contents to allow edits
   * @param folderPath Path to the folder to unlock
   * @returns True if the folder was successfully unlocked
   */
  unlockFolder(folderPath: string) {
    return this.#filesStore.unlockFolder(folderPath);
  }

  /**
   * Check if a file is locked
   * @param filePath Path to the file to check
   * @returns Object with locked status, lock mode, and what caused the lock
   */
  isFileLocked(filePath: string) {
    return this.#filesStore.isFileLocked(filePath);
  }

  /**
   * Check if a folder is locked
   * @param folderPath Path to the folder to check
   * @returns Object with locked status, lock mode, and what caused the lock
   */
  isFolderLocked(folderPath: string) {
    return this.#filesStore.isFolderLocked(folderPath);
  }

  /**
   * Clear all locks for the current chat (useful when streaming errors occur)
   */
  clearAllLocks() {
    return this.#filesStore.clearAllLocksForCurrentChat();
  }

  async createFile(filePath: string, content: string | Uint8Array = '') {
    try {
      const success = await this.#filesStore.createFile(filePath, content);

      if (success) {
        this.setSelectedFile(filePath);

        /*
         * For empty files, we need to ensure they're not marked as unsaved
         * Only check for empty string, not empty Uint8Array
         */
        if (typeof content === 'string' && content === '') {
          const newUnsavedFiles = new Set(this.unsavedFiles.get());
          newUnsavedFiles.delete(filePath);
          this.unsavedFiles.set(newUnsavedFiles);
        }
      }

      return success;
    } catch (error) {
      console.error('Failed to create file:', error);
      throw error;
    }
  }

  async createFolder(folderPath: string) {
    try {
      return await this.#filesStore.createFolder(folderPath);
    } catch (error) {
      console.error('Failed to create folder:', error);
      throw error;
    }
  }

  async deleteFile(filePath: string) {
    try {
      const currentDocument = this.currentDocument.get();
      const isCurrentFile = currentDocument?.filePath === filePath;

      const success = await this.#filesStore.deleteFile(filePath);

      if (success) {
        const newUnsavedFiles = new Set(this.unsavedFiles.get());

        if (newUnsavedFiles.has(filePath)) {
          newUnsavedFiles.delete(filePath);
          this.unsavedFiles.set(newUnsavedFiles);
        }

        if (isCurrentFile) {
          const files = this.files.get();

          let nextFile: string | undefined = undefined;

          for (const [path, dirent] of Object.entries(files)) {
            if (dirent?.type === 'file') {
              nextFile = path;
              break;
            }
          }

          this.setSelectedFile(nextFile);
        }
      }

      return success;
    } catch (error) {
      console.error('Failed to delete file:', error);
      throw error;
    }
  }

  async deleteFolder(folderPath: string) {
    try {
      const currentDocument = this.currentDocument.get();
      const isInCurrentFolder = currentDocument?.filePath?.startsWith(folderPath + '/');

      const success = await this.#filesStore.deleteFolder(folderPath);

      if (success) {
        const unsavedFiles = this.unsavedFiles.get();
        const newUnsavedFiles = new Set<string>();

        for (const file of unsavedFiles) {
          if (!file.startsWith(folderPath + '/')) {
            newUnsavedFiles.add(file);
          }
        }

        if (newUnsavedFiles.size !== unsavedFiles.size) {
          this.unsavedFiles.set(newUnsavedFiles);
        }

        if (isInCurrentFolder) {
          const files = this.files.get();

          let nextFile: string | undefined = undefined;

          for (const [path, dirent] of Object.entries(files)) {
            if (dirent?.type === 'file') {
              nextFile = path;
              break;
            }
          }

          this.setSelectedFile(nextFile);
        }
      }

      return success;
    } catch (error) {
      console.error('Failed to delete folder:', error);
      throw error;
    }
  }

  abortAllActions() {
    const artifacts = this.artifacts.get();

    for (const artifact of Object.values(artifacts)) {
      if (artifact.runner) {
        artifact.runner.abortAllActions();
      }
    }

    if (this.boltTerminal) {
      try {
        this.boltTerminal.terminal?.input('\x03');
      } catch (error) {
        console.error('Failed to interrupt terminal during abort:', error);
      }
    }

    this.actionAlert.set(undefined);
  }

  setReloadedMessages(messages: string[]) {
    this.#reloadedMessages = new Set(messages);
  }

  addArtifact({ messageId, title, id, type }: ArtifactCallbackData) {
    const artifact = this.#getArtifact(id);

    if (artifact) {
      return;
    }

    if (!this.artifactIdList.includes(id)) {
      this.artifactIdList.push(id);
    }

    this.artifacts.setKey(id, {
      id,
      title,
      closed: false,
      type,
      runner: new ActionRunner(
        webcontainer,
        () => this.boltTerminal,
        (alert) => {
          if (this.#reloadedMessages.has(messageId)) {
            return;
          }

          this.actionAlert.set(alert);
        },
        (alert) => {
          if (this.#reloadedMessages.has(messageId)) {
            return;
          }

          this.supabaseAlert.set(alert);
        },
        (alert) => {
          if (this.#reloadedMessages.has(messageId)) {
            return;
          }

          this.deployAlert.set(alert);
        },
      ),
    });
  }

  updateArtifact({ artifactId }: ArtifactCallbackData, state: Partial<ArtifactUpdateState>) {
    if (!artifactId) {
      return;
    }

    const artifact = this.#getArtifact(artifactId);

    if (!artifact) {
      return;
    }

    this.artifacts.setKey(artifactId, { ...artifact, ...state });
  }
  addAction(data: ActionCallbackData) {
    // this._addAction(data);

    this.addToExecutionQueue(() => this._addAction(data));
  }

  /**
   * Add a replayed history action without scheduling a per-action running
   * update. The batch restore settles the whole set with one store update.
   */
  addHistoryAction(data: ActionCallbackData) {
    this.addToExecutionQueue(() => this._addAction(data, { deferStatus: true }));
  }

  async _addAction(data: ActionCallbackData, options?: { deferStatus?: boolean }) {
    const { artifactId } = data;

    const artifact = this.#getArtifact(artifactId);

    if (!artifact) {
      unreachable('Artifact not found');
    }

    return artifact.runner.addAction(data, options);
  }

  runAction(data: ActionCallbackData, isStreaming: boolean = false, options?: RunActionOptions) {
    const generation = this.#actionGeneration;
    const streamKey = `${data.artifactId}:${data.actionId}`;

    if (isStreaming) {
      const pending = this.#pendingStreamActions.get(streamKey);

      if (pending) {
        clearTimeout(pending.timer);
      }

      const timer = setTimeout(() => {
        this.#pendingStreamActions.delete(streamKey);

        if (generation === this.#actionGeneration) {
          void this.#trackAction(data, true, generation, options).catch((error) => {
            logger.error('Streamed action failed', error);
          });
        }
      }, 100);

      this.#pendingStreamActions.set(streamKey, { data, generation, timer });
    } else {
      const queuedAction = this.addToExecutionQueue(() => this.#trackAction(data, isStreaming, generation, options));

      if (data.action.type === 'file') {
        this.#fileActionQueue = queuedAction;
      }
    }
  }
  async #trackAction(data: ActionCallbackData, isStreaming: boolean, generation: number, options?: RunActionOptions) {
    if (generation !== this.#actionGeneration) {
      return;
    }

    const task = this._runAction(data, isStreaming, generation, options);
    this.#inFlightActionTasks.add(task);

    try {
      await task;
    } finally {
      this.#inFlightActionTasks.delete(task);
    }
  }

  async _runAction(
    data: ActionCallbackData,
    isStreaming: boolean = false,
    generation = this.#actionGeneration,
    options?: RunActionOptions,
  ) {
    if (generation !== this.#actionGeneration) {
      return;
    }

    const { artifactId } = data;

    const artifact = this.#getArtifact(artifactId);

    if (!artifact) {
      unreachable('Artifact not found');
    }

    const action = artifact.runner.actions.get()[data.actionId];

    if (!action || action.executed) {
      return;
    }

    if (data.action.type === 'file') {
      if (!data.action.filePath) {
        if (!this.#skippedFileActions.has(action)) {
          this.#skippedFileActions.add(action);
          logger.warn('File action has no filePath; it cannot be written to the project');
        }

        return;
      }

      const wc = await webcontainer;

      if (generation !== this.#actionGeneration) {
        return;
      }

      const fullPath = path.isAbsolute(data.action.filePath)
        ? path.normalize(data.action.filePath)
        : path.join(wc.workdir, data.action.filePath);

      const relativePath = path.relative(wc.workdir, fullPath);

      if (relativePath === '..' || relativePath.startsWith('../') || path.isAbsolute(relativePath)) {
        throw new Error(`Cannot update file outside the project directory: ${data.action.filePath}`);
      }

      /*
       * For scoped locks, we would need to implement diff checking here
       * to determine if the AI is modifying existing code or just adding new code
       * This is a more complex feature that would be implemented in a future update
       */

      const existingFile = this.#filesStore.getFile(fullPath);
      const contentAlreadyRestored = existingFile?.type === 'file' && existingFile.content === data.action.content;

      if (contentAlreadyRestored) {
        /*
         * Replaying history after a snapshot restore would otherwise rewrite
         * every file and steal focus for each one. The file is already on disk
         * and in the editor, so only settle the action state.
         */
        this.#editorStore.updateFile(fullPath, data.action.content);

        if (!isStreaming) {
          artifact.runner.markActionComplete(data.actionId);
        }

        return;
      }

      if (options?.autoSelectFile !== false && this.selectedFile.value !== fullPath) {
        this.setSelectedFile(fullPath);
      }

      if (this.currentView.value !== 'code' && this.userSelectedView.get() === undefined) {
        this.currentView.set('code');
      }

      const doc = this.#editorStore.documents.get()[fullPath];

      if (!doc) {
        await artifact.runner.runAction(data, isStreaming);

        if (generation !== this.#actionGeneration) {
          return;
        }
      }

      /*
       * The first write can happen before FilesStore's WebContainer watcher
       * is ready. Register the file directly when that watcher has not
       * populated the store, so imported projects do not remain invisible
       * in the file tree and editor.
       */
      if (!this.#filesStore.getFile(fullPath)) {
        await this.#filesStore.createFile(fullPath, data.action.content);

        if (generation !== this.#actionGeneration) {
          return;
        }
      }

      this.#editorStore.updateFile(fullPath, data.action.content);

      if (!isStreaming && data.action.content) {
        await this.saveFile(fullPath);

        if (generation !== this.#actionGeneration) {
          return;
        }
      }

      if (!isStreaming) {
        await artifact.runner.runAction(data);
        this.resetAllFileModifications();
      }
    } else {
      await artifact.runner.runAction(data);
    }
  }

  #getArtifact(id: string) {
    const artifacts = this.artifacts.get();
    return artifacts[id];
  }

  async downloadZip() {
    const files = this.files.get();
    const [zipModule, fileSaverModule] = await Promise.all([import('jszip'), import('file-saver')]);
    const zip = new zipModule.default();

    // Get the project name from the description input, or use a default name
    const projectName = (description.value ?? 'project').toLocaleLowerCase().split(' ').join('_');

    // Generate a simple 6-character hash based on the current timestamp
    const timestampHash = Date.now().toString(36).slice(-6);
    const uniqueProjectName = `${projectName}_${timestampHash}`;

    for (const [filePath, dirent] of Object.entries(files)) {
      if (dirent?.type === 'file' && !dirent.isBinary) {
        const relativePath = extractRelativePath(filePath);

        // split the path into segments
        const pathSegments = relativePath.split('/');

        // if there's more than one segment, we need to create folders
        if (pathSegments.length > 1) {
          let currentFolder = zip;

          for (let i = 0; i < pathSegments.length - 1; i++) {
            currentFolder = currentFolder.folder(pathSegments[i])!;
          }
          currentFolder.file(pathSegments[pathSegments.length - 1], dirent.content);
        } else {
          // if there's only one segment, it's a file in the root
          zip.file(relativePath, dirent.content);
        }
      }
    }

    // Generate the zip file and save it
    const content = await zip.generateAsync({ type: 'blob' });
    fileSaverModule.default.saveAs(content, `${uniqueProjectName}.zip`);
  }

  async syncFiles(targetHandle: FileSystemDirectoryHandle) {
    const files = this.files.get();
    const syncedFiles = [];

    for (const [filePath, dirent] of Object.entries(files)) {
      if (dirent?.type === 'file' && !dirent.isBinary) {
        const relativePath = extractRelativePath(filePath);
        const pathSegments = relativePath.split('/');

        let currentHandle = targetHandle;

        for (let i = 0; i < pathSegments.length - 1; i++) {
          currentHandle = await currentHandle.getDirectoryHandle(pathSegments[i], { create: true });
        }

        // create or get the file
        const fileHandle = await currentHandle.getFileHandle(pathSegments[pathSegments.length - 1], {
          create: true,
        });

        // write the file content
        const writable = await fileHandle.createWritable();
        await writable.write(dirent.content);
        await writable.close();

        syncedFiles.push(relativePath);
      }
    }

    return syncedFiles;
  }

  async pushToRepository(
    provider: 'github' | 'gitlab',
    repoName: string,
    commitMessage?: string,
    username?: string,
    token?: string,
    isPrivate: boolean = false,
    branchName: string = 'main',
  ) {
    try {
      const isGitHub = provider === 'github';
      const isGitLab = provider === 'gitlab';

      const authToken = token || Cookies.get(isGitHub ? 'githubToken' : 'gitlabToken');
      const owner = username || Cookies.get(isGitHub ? 'githubUsername' : 'gitlabUsername');

      if (!authToken || !owner) {
        throw new Error(`${provider} token or username is not set in cookies or provided.`);
      }

      const files = this.files.get();

      if (!files || Object.keys(files).length === 0) {
        throw new Error('No files found to push');
      }

      if (isGitHub) {
        // Initialize Octokit with the auth token
        const octokitModule = await import('@octokit/rest');
        const octokit = new octokitModule.Octokit({ auth: authToken });

        // Check if the repository already exists before creating it
        let repo: RestEndpointMethodTypes['repos']['get']['response']['data'];
        let visibilityJustChanged = false;

        try {
          const resp = await octokit.repos.get({ owner, repo: repoName });
          repo = resp.data;
          console.log('Repository already exists, using existing repo');

          // Check if we need to update visibility of existing repo
          if (repo.private !== isPrivate) {
            console.log(
              `Updating repository visibility from ${repo.private ? 'private' : 'public'} to ${isPrivate ? 'private' : 'public'}`,
            );

            try {
              // Update repository visibility using the update method
              const { data: updatedRepo } = await octokit.repos.update({
                owner,
                repo: repoName,
                private: isPrivate,
              });

              console.log('Repository visibility updated successfully');
              repo = updatedRepo;
              visibilityJustChanged = true;

              // Add a delay after changing visibility to allow GitHub to fully process the change
              console.log('Waiting for visibility change to propagate...');
              await new Promise((resolve) => setTimeout(resolve, 3000)); // 3 second delay
            } catch (visibilityError) {
              console.error('Failed to update repository visibility:', visibilityError);

              // Continue with push even if visibility update fails
            }
          }
        } catch (error) {
          if (error instanceof Error && 'status' in error && error.status === 404) {
            // Repository doesn't exist, so create a new one
            console.log(`Creating new repository with private=${isPrivate}`);

            // Create new repository with specified privacy setting
            const createRepoOptions = {
              name: repoName,
              private: isPrivate,
              auto_init: true,
            };

            console.log('Create repo options:', createRepoOptions);

            const { data: newRepo } = await octokit.repos.createForAuthenticatedUser(createRepoOptions);

            console.log('Repository created:', newRepo.html_url, 'Private:', newRepo.private);
            repo = newRepo;

            // Add a small delay after creating a repository to allow GitHub to fully initialize it
            console.log('Waiting for repository to initialize...');
            await new Promise((resolve) => setTimeout(resolve, 2000)); // 2 second delay
          } else {
            console.error('Cannot create repo:', error);
            throw error; // Some other error occurred
          }
        }

        // Get all files
        const files = this.files.get();

        if (!files || Object.keys(files).length === 0) {
          throw new Error('No files found to push');
        }

        // Function to push files with retry logic
        const pushFilesToRepo = async (attempt = 1): Promise<string> => {
          const maxAttempts = 3;

          try {
            console.log(`Pushing files to repository (attempt ${attempt}/${maxAttempts})...`);

            // Create blobs for each file
            const blobs = await Promise.all(
              Object.entries(files).map(async ([filePath, dirent]) => {
                if (dirent?.type === 'file' && dirent.content) {
                  const { data: blob } = await octokit.git.createBlob({
                    owner: repo.owner.login,
                    repo: repo.name,
                    content: Buffer.from(dirent.content).toString('base64'),
                    encoding: 'base64',
                  });
                  return { path: extractRelativePath(filePath), sha: blob.sha };
                }

                return null;
              }),
            );

            const validBlobs = blobs.filter(Boolean); // Filter out any undefined blobs

            if (validBlobs.length === 0) {
              throw new Error('No valid files to push');
            }

            // Refresh repository reference to ensure we have the latest data
            const repoRefresh = await octokit.repos.get({ owner, repo: repoName });
            repo = repoRefresh.data;

            // Get the latest commit SHA (assuming main branch, update dynamically if needed)
            const { data: ref } = await octokit.git.getRef({
              owner: repo.owner.login,
              repo: repo.name,
              ref: `heads/${repo.default_branch || 'main'}`, // Handle dynamic branch
            });

            const latestCommitSha = ref.object.sha;

            // Create a new tree
            const { data: newTree } = await octokit.git.createTree({
              owner: repo.owner.login,
              repo: repo.name,
              base_tree: latestCommitSha,
              tree: validBlobs.map((blob) => ({
                path: blob!.path,
                mode: '100644',
                type: 'blob',
                sha: blob!.sha,
              })),
            });

            // Create a new commit
            const { data: newCommit } = await octokit.git.createCommit({
              owner: repo.owner.login,
              repo: repo.name,
              message: commitMessage || 'Initial commit from your app',
              tree: newTree.sha,
              parents: [latestCommitSha],
            });

            // Update the reference
            await octokit.git.updateRef({
              owner: repo.owner.login,
              repo: repo.name,
              ref: `heads/${repo.default_branch || 'main'}`, // Handle dynamic branch
              sha: newCommit.sha,
            });

            console.log('Files successfully pushed to repository');

            return repo.html_url;
          } catch (error) {
            console.error(`Error during push attempt ${attempt}:`, error);

            // If we've just changed visibility and this is not our last attempt, wait and retry
            if ((visibilityJustChanged || attempt === 1) && attempt < maxAttempts) {
              const delayMs = attempt * 2000; // Increasing delay with each attempt
              console.log(`Waiting ${delayMs}ms before retry...`);
              await new Promise((resolve) => setTimeout(resolve, delayMs));

              return pushFilesToRepo(attempt + 1);
            }

            throw error; // Rethrow if we're out of attempts
          }
        };

        // Execute the push function with retry logic
        const repoUrl = await pushFilesToRepo();

        // Return the repository URL
        return repoUrl;
      }

      if (isGitLab) {
        const { GitLabApiService: gitLabApiServiceClass } = await import('~/lib/services/gitlabApiService');
        const gitLabApiService = new gitLabApiServiceClass(authToken, 'https://gitlab.com');

        // Check or create repo
        let repo = await gitLabApiService.getProject(owner, repoName);

        if (!repo) {
          repo = await gitLabApiService.createProject(repoName, isPrivate);
          await new Promise((r) => setTimeout(r, 2000)); // Wait for repo initialization
        }

        // Check if branch exists, create if not
        const branchRes = await gitLabApiService.getFile(repo.id, 'README.md', branchName).catch(() => null);

        if (!branchRes || !branchRes.ok) {
          // Create branch from default
          await gitLabApiService.createBranch(repo.id, branchName, repo.default_branch);
          await new Promise((r) => setTimeout(r, 1000));
        }

        const actions = Object.entries(files).reduce(
          (acc, [filePath, dirent]) => {
            if (dirent?.type === 'file' && dirent.content) {
              acc.push({
                action: 'create',
                file_path: extractRelativePath(filePath),
                content: dirent.content,
              });
            }

            return acc;
          },
          [] as { action: 'create' | 'update'; file_path: string; content: string }[],
        );

        // Check which files exist and update action accordingly
        for (const action of actions) {
          const fileCheck = await gitLabApiService.getFile(repo.id, action.file_path, branchName);

          if (fileCheck.ok) {
            action.action = 'update';
          }
        }

        // Commit all files
        await gitLabApiService.commitFiles(repo.id, {
          branch: branchName,
          commit_message: commitMessage || 'Commit multiple files',
          actions,
        });

        return repo.web_url;
      }

      // Should not reach here since we only handle GitHub and GitLab
      throw new Error(`Unsupported provider: ${provider}`);
    } catch (error) {
      console.error('Error pushing to repository:', error);
      throw error; // Rethrow the error for further handling
    }
  }
}

export const workbenchStore = new WorkbenchStore();
