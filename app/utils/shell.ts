import type { WebContainer, WebContainerProcess } from '@webcontainer/api';
import { atom } from 'nanostores';
import { withResolvers } from './promises';
import { expoUrlAtom } from '~/lib/stores/qrCodeStore';
import { recordTerminalCommand } from '~/lib/stores/terminalContext';
import { markWorkspaceUsed } from '~/lib/webcontainer/workspace-usage';
import type { ITerminal } from '~/types/terminal';

export async function newShellProcess(webcontainer: WebContainer, terminal: ITerminal, terminalName = 'Terminal') {
  const args: string[] = [];
  markWorkspaceUsed(webcontainer);

  // we spawn a JSH process with a fallback cols and rows in case the process is not attached yet to a visible terminal
  const process = await webcontainer.spawn('/bin/jsh', ['--osc', ...args], {
    terminal: {
      cols: terminal.cols ?? 80,
      rows: terminal.rows ?? 15,
    },
  });

  const input = process.input.getWriter();
  const output = process.output;

  const jshReady = withResolvers<void>();

  let isInteractive = false;
  let pendingCommand = '';
  let activeCommand = '';
  let activeCommandOutput = '';

  output.pipeTo(
    new WritableStream({
      write(data) {
        if (!isInteractive) {
          const [, osc] = data.match(/\x1b\]654;([^\x07]+)\x07/) || [];

          if (osc === 'interactive') {
            // wait until we see the interactive OSC
            isInteractive = true;

            jshReady.resolve();
          }
        }

        terminal.write(data);

        if (activeCommand) {
          activeCommandOutput += data;

          const exitMatch = activeCommandOutput.match(/\x1b\]654;exit=?(-?\d+)(?::\d+)?\x07/);

          if (exitMatch) {
            recordTerminalCommand({
              terminalName,
              command: activeCommand,
              output: cleanTerminalOutput(activeCommandOutput),
              exitCode: Number(exitMatch[1]),
            });
            activeCommand = '';
            activeCommandOutput = '';
          } else if (activeCommandOutput.length > 100_000) {
            activeCommandOutput = activeCommandOutput.slice(-80_000);
          }
        }

        // Capture terminal output for debugging
        try {
          import('~/utils/debugLogger')
            .then(({ captureTerminalLog }) => {
              // Clean the data by removing ANSI escape sequences for logging
              const cleanData = data.replace(/\x1b\[[0-9;]*[mG]/g, '').trim();

              if (cleanData) {
                captureTerminalLog(cleanData, 'output');
              }
            })
            .catch(() => {
              // Ignore if debug logger is not available
            });
        } catch {
          // Ignore errors in debug logging
        }
      },
    }),
  );

  terminal.onData((data) => {
    // console.log('terminal onData', { data, isInteractive });

    if (isInteractive) {
      input.write(data);

      const printableInput = data.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');

      for (const character of printableInput) {
        if (character === '\r' || character === '\n') {
          const command = pendingCommand.trim();

          if (command) {
            activeCommand = command;
            activeCommandOutput = '';
          }

          pendingCommand = '';
        } else if (character === '\x7f' || character === '\b') {
          pendingCommand = pendingCommand.slice(0, -1);
        } else if (character === '\x15') {
          pendingCommand = '';
        } else if (character >= ' ') {
          pendingCommand += character;
        }
      }

      // Capture terminal input for debugging
      try {
        import('~/utils/debugLogger')
          .then(({ captureTerminalLog }) => {
            // Clean the data and check if it's a command (not just cursor movement)
            const cleanData = data.replace(/\x1b\[[0-9;]*[A-Z]/g, '').trim();

            if (cleanData && cleanData !== '\r' && cleanData !== '\n') {
              captureTerminalLog(cleanData, 'input');
            }
          })
          .catch(() => {
            // Ignore if debug logger is not available
          });
      } catch {
        // Ignore errors in debug logging
      }
    }
  });

  await jshReady.promise;

  return process;
}

export type ExecutionResult = { output: string; exitCode: number } | undefined;

export class BoltShell {
  #initialized: (() => void) | undefined;
  #readyPromise: Promise<void>;
  #webcontainer: WebContainer | undefined;
  #terminal: ITerminal | undefined;
  #process: WebContainerProcess | undefined;
  executionState = atom<
    { sessionId: string; active: boolean; executionPrms?: Promise<any>; abort?: () => void } | undefined
  >();
  #outputStream: ReadableStreamDefaultReader<string> | undefined;
  #outputBuffer = '';
  #commandPreparationQueue: Promise<void> = Promise.resolve();
  #shellInputStream: WritableStreamDefaultWriter<string> | undefined;

  constructor() {
    this.#readyPromise = new Promise((resolve) => {
      this.#initialized = resolve;
    });
  }

  ready() {
    return this.#readyPromise;
  }

  async init(webcontainer: WebContainer, terminal: ITerminal) {
    this.#webcontainer = webcontainer;
    this.#terminal = terminal;

    // Use all three streams from tee: one for terminal, one for command execution, one for Expo URL detection
    const { process, commandStream, expoUrlStream } = await this.newBoltShellProcess(webcontainer, terminal);
    this.#process = process;
    this.#outputStream = commandStream.getReader();

    // Start background Expo URL watcher immediately
    this._watchExpoUrlInBackground(expoUrlStream);

    await this.waitTillOscCode('interactive');
    this.#initialized?.();
  }

  async newBoltShellProcess(webcontainer: WebContainer, terminal: ITerminal) {
    const args: string[] = [];
    markWorkspaceUsed(webcontainer);

    const process = await webcontainer.spawn('/bin/jsh', ['--osc', ...args], {
      terminal: {
        cols: terminal.cols ?? 80,
        rows: terminal.rows ?? 15,
      },
    });

    const input = process.input.getWriter();
    this.#shellInputStream = input;

    // Tee the output so we can have three independent readers
    const [streamA, streamB] = process.output.tee();
    const [streamC, streamD] = streamB.tee();

    const jshReady = withResolvers<void>();

    let isInteractive = false;
    streamA.pipeTo(
      new WritableStream({
        write(data) {
          if (!isInteractive) {
            const [, osc] = data.match(/\x1b\]654;([^\x07]+)\x07/) || [];

            if (osc === 'interactive') {
              isInteractive = true;
              jshReady.resolve();
            }
          }

          terminal.write(data);
        },
      }),
    );

    terminal.onData((data) => {
      if (isInteractive) {
        input.write(data);
      }
    });

    await jshReady.promise;

    // Return all streams for use in init
    return { process, terminalStream: streamA, commandStream: streamC, expoUrlStream: streamD };
  }

  // Dedicated background watcher for Expo URL
  private async _watchExpoUrlInBackground(stream: ReadableStream<string>) {
    const reader = stream.getReader();

    let buffer = '';

    const expoUrlRegex = /(exp:\/\/[^\s]+)/;

    while (true) {
      const { value, done } = await reader.read();

      if (done) {
        break;
      }

      buffer += value || '';

      const expoUrlMatch = buffer.match(expoUrlRegex);

      if (expoUrlMatch) {
        const cleanUrl = expoUrlMatch[1]
          .replace(/[\u001b\u009b][[()#;?]*(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]/g, '')
          .replace(/[^\x20-\x7E]+$/g, '');
        expoUrlAtom.set(cleanUrl);
        buffer = buffer.slice(buffer.indexOf(expoUrlMatch[1]) + expoUrlMatch[1].length);
      }

      if (buffer.length > 2048) {
        buffer = buffer.slice(-2048);
      }
    }
  }

  get terminal() {
    return this.#terminal;
  }

  get process() {
    return this.#process;
  }

  async stop(expectedSessionId?: string) {
    const state = this.executionState.get();

    if (!state?.active || (expectedSessionId !== undefined && state.sessionId !== expectedSessionId)) {
      return;
    }

    state.abort?.();
    this.terminal?.input('\x03');

    /*
     * The command reader owns the output stream. Wait for its exit signal
     * before a chat reset removes files still watched by the dev server.
     */
    await state.executionPrms;
  }

  async executeCommand(
    sessionId: string,
    command: string,
    abort?: () => void,
    abortSignal?: AbortSignal,
  ): Promise<ExecutionResult> {
    if (!this.process || !this.terminal) {
      return undefined;
    }

    const prepared = this.#commandPreparationQueue.then(async () => {
      if (abortSignal?.aborted) {
        return { executionPromise: Promise.resolve(undefined) };
      }

      const state = this.executionState.get();

      if (state?.active) {
        /*
         * The outgoing reader consumes exit before the incoming reader consumes
         * prompt. Both signals can arrive in the same WebContainer output chunk.
         */
        await this.stop(state.sessionId);
      } else {
        this.terminal!.input('\x03');
      }

      await this.waitTillOscCode('prompt');

      if (abortSignal?.aborted) {
        return { executionPromise: Promise.resolve(undefined) };
      }

      this.terminal!.input(command.trim() + '\n');

      const executionPromise = this.getCurrentExecutionResult();
      this.executionState.set({ sessionId, active: true, executionPrms: executionPromise, abort });

      /*
       * Release preparation once the command starts; a dev server can run until
       * the next command interrupts it without blocking the preparation queue.
       */
      return { executionPromise };
    });
    this.#commandPreparationQueue = prepared.then(
      () => undefined,
      () => undefined,
    );

    const { executionPromise } = await prepared;

    const resp = await executionPromise;

    if (this.executionState.get()?.executionPrms === executionPromise) {
      this.executionState.set({ sessionId, active: false });
    }

    if (resp) {
      try {
        resp.output = cleanTerminalOutput(resp.output);
      } catch (error) {
        console.log('failed to format terminal output', error);
      }

      recordTerminalCommand({
        terminalName: 'Bolt Terminal',
        command,
        output: resp.output,
        exitCode: resp.exitCode,
      });
    }

    return resp;
  }

  async getCurrentExecutionResult(): Promise<ExecutionResult> {
    const { output, exitCode } = await this.waitTillOscCode('exit');
    return { output, exitCode };
  }

  onQRCodeDetected?: (qrCode: string) => void;

  async waitTillOscCode(waitCode: string) {
    let fullOutput = '';
    let exitCode: number = 0;

    if (!this.#outputStream) {
      return { output: fullOutput, exitCode };
    }

    const tappedStream = this.#outputStream;

    while (true) {
      const oscPattern = /\x1b\]654;([^\x07=]+)=?((-?\d+):(\d+))?\x07/g;

      let match: RegExpExecArray | null;

      while ((match = oscPattern.exec(this.#outputBuffer))) {
        if (match[1] === 'exit') {
          exitCode = parseInt(match[4], 10);
        }

        if (match[1] === waitCode) {
          const end = match.index + match[0].length;
          fullOutput += this.#outputBuffer.slice(0, end);
          this.#outputBuffer = this.#outputBuffer.slice(end);

          return { output: fullOutput, exitCode };
        }
      }

      const { value, done } = await tappedStream.read();

      if (done) {
        fullOutput += this.#outputBuffer;
        this.#outputBuffer = '';
        break;
      }

      this.#outputBuffer += value || '';
    }

    return { output: fullOutput, exitCode };
  }
}

/**
 * Cleans and formats terminal output while preserving structure and paths
 * Handles ANSI, OSC, and various terminal control sequences
 */
export function cleanTerminalOutput(input: string): string {
  // Step 1: Remove OSC sequences (including those with parameters)
  const removeOsc = input
    .replace(/\x1b\](\d+;[^\x07\x1b]*|\d+[^\x07\x1b]*)\x07/g, '')
    .replace(/\](\d+;[^\n]*|\d+[^\n]*)/g, '');

  // Step 2: Remove ANSI escape sequences and color codes more thoroughly
  const removeAnsi = removeOsc
    // Remove all escape sequences with parameters
    .replace(/\u001b\[[\?]?[0-9;]*[a-zA-Z]/g, '')
    .replace(/\x1b\[[\?]?[0-9;]*[a-zA-Z]/g, '')
    // Remove color codes
    .replace(/\u001b\[[0-9;]*m/g, '')
    .replace(/\x1b\[[0-9;]*m/g, '')
    // Clean up any remaining escape characters
    .replace(/\u001b/g, '')
    .replace(/\x1b/g, '');

  // Step 3: Clean up carriage returns and newlines
  const cleanNewlines = removeAnsi
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n{3,}/g, '\n\n');

  // Step 4: Add newlines at key breakpoints while preserving paths
  const formatOutput = cleanNewlines
    // Preserve prompt line
    .replace(/^([~\/][^\n❯]+)❯/m, '$1\n❯')
    // Add newline before command output indicators
    .replace(/(?<!^|\n)>/g, '\n>')
    // Add newline before error keywords without breaking paths
    .replace(/(?<!^|\n|\w)(error|failed|warning|Error|Failed|Warning):/g, '\n$1:')
    // Add newline before 'at' in stack traces without breaking paths
    .replace(/(?<!^|\n|\/)(at\s+(?!async|sync))/g, '\nat ')
    // Ensure 'at async' stays on same line
    .replace(/\bat\s+async/g, 'at async')
    // Add newline before npm error indicators
    .replace(/(?<!^|\n)(npm ERR!)/g, '\n$1');

  // Step 5: Clean up whitespace while preserving intentional spacing
  const cleanSpaces = formatOutput
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');

  // Step 6: Final cleanup
  return cleanSpaces
    .replace(/\n{3,}/g, '\n\n') // Replace multiple newlines with double newlines
    .replace(/:\s+/g, ': ') // Normalize spacing after colons
    .replace(/\s{2,}/g, ' ') // Remove multiple spaces
    .replace(/^\s+|\s+$/g, '') // Trim start and end
    .replace(/\u0000/g, ''); // Remove null characters
}

export function newBoltShellProcess() {
  return new BoltShell();
}
