import type { WebContainer } from '@webcontainer/api';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { ActionRunner } from './action-runner';
import type { BoltShell } from '~/utils/shell';

describe('ActionRunner file actions', () => {
  it('writes project-relative and absolute paths to the same workspace location', async () => {
    const segment = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/);
    const directories = fc.array(segment, { maxLength: 4 });

    await fc.assert(
      fc.asyncProperty(directories, segment, fc.string(), async (parents, name, content) => {
        const workdir = '/home/project';
        const relativePath = [...parents, `${name}.txt`].join('/');

        for (const filePath of [relativePath, `${workdir}/${relativePath}`]) {
          const fs = { mkdir: vi.fn(), writeFile: vi.fn() };
          const container = { workdir, fs } as unknown as WebContainer;
          const runner = new ActionRunner(Promise.resolve(container), () => ({}) as BoltShell);

          const action = {
            artifactId: 'artifact',
            messageId: 'message',
            actionId: 'write',
            action: { type: 'file' as const, filePath, content },
          };

          runner.addAction(action);
          await runner.runAction(action);

          expect(fs.writeFile).toHaveBeenCalledExactlyOnceWith(relativePath, content);
          expect(runner.actions.get().write.status).toBe('complete');

          if (parents.length > 0) {
            expect(fs.mkdir).toHaveBeenCalledExactlyOnceWith(parents.join('/'), { recursive: true });
          } else {
            expect(fs.mkdir).not.toHaveBeenCalled();
          }
        }
      }),
    );
  });

  it('marks a file action failed when creating its directory fails', async () => {
    const webcontainer = {
      workdir: '/project',
      fs: {
        mkdir: vi.fn().mockRejectedValue(new Error('filesystem unavailable')),
        writeFile: vi.fn(),
      },
    } as unknown as WebContainer;

    const runner = new ActionRunner(Promise.resolve(webcontainer), () => ({}) as BoltShell);

    const action = {
      artifactId: 'artifact-1',
      messageId: 'message-1',
      actionId: 'action-1',
      action: { type: 'file' as const, filePath: 'src/App.tsx', content: 'export default function App() {}' },
    };

    runner.addAction(action);
    await runner.runAction(action);

    expect(runner.actions.get()['action-1']).toMatchObject({ status: 'failed', error: 'Action failed' });
    expect(webcontainer.fs.writeFile).not.toHaveBeenCalled();
  });

  it('marks a file action failed when writing the file fails', async () => {
    const webcontainer = {
      workdir: '/project',
      fs: {
        mkdir: vi.fn().mockResolvedValue(undefined),
        writeFile: vi.fn().mockRejectedValue(new Error('disk full')),
      },
    } as unknown as WebContainer;

    const runner = new ActionRunner(Promise.resolve(webcontainer), () => ({}) as BoltShell);

    const action = {
      artifactId: 'artifact-1',
      messageId: 'message-1',
      actionId: 'action-2',
      action: { type: 'file' as const, filePath: 'src/App.tsx', content: 'export default function App() {}' },
    };

    runner.addAction(action);
    await runner.runAction(action);

    expect(runner.actions.get()['action-2']).toMatchObject({ status: 'failed', error: 'Action failed' });
    expect(webcontainer.fs.writeFile).toHaveBeenCalledWith('src/App.tsx', 'export default function App() {}');
  });
});

describe('ActionRunner cancellation', () => {
  it('does not start an outgoing server after cancellation while its shell was initializing', async () => {
    vi.useFakeTimers();

    try {
      let ready!: () => void;

      const shellReady = new Promise<void>((resolve) => {
        ready = resolve;
      });

      const executeCommand = vi.fn();

      const runner = new ActionRunner(
        Promise.resolve({} as WebContainer),
        () => ({ ready: () => shellReady, executeCommand, terminal: {}, process: {} }) as unknown as BoltShell,
      );
      const action = {
        artifactId: 'old-project',
        messageId: 'old-message',
        actionId: 'old-server',
        action: { type: 'start' as const, content: 'npm run dev' },
      };

      runner.addAction(action);

      const running = runner.runAction(action);
      await Promise.resolve();
      runner.abortAllActions();
      ready();
      await vi.advanceTimersByTimeAsync(2000);
      await running;

      expect(executeCommand).not.toHaveBeenCalled();
      expect(runner.actions.get()['old-server'].status).toBe('aborted');
    } finally {
      vi.useRealTimers();
    }
  });
});
