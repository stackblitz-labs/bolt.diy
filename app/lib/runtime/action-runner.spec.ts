import type { WebContainer } from '@webcontainer/api';
import { describe, expect, it, vi } from 'vitest';
import { ActionRunner } from './action-runner';
import type { BoltShell } from '~/utils/shell';

describe('ActionRunner file actions', () => {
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

  it('marks a restored batch complete with one actions update', async () => {
    const webcontainer = {
      workdir: '/project',
      fs: { mkdir: vi.fn(), writeFile: vi.fn() },
    } as unknown as WebContainer;

    const runner = new ActionRunner(Promise.resolve(webcontainer), () => ({}) as BoltShell);
    const onChange = vi.fn();

    runner.actions.listen(onChange);
    runner.addAction({
      artifactId: 'artifact-1',
      messageId: 'message-1',
      actionId: 'batch-1',
      action: { type: 'file' as const, filePath: 'src/a.ts', content: 'a' },
    });
    runner.addAction({
      artifactId: 'artifact-1',
      messageId: 'message-1',
      actionId: 'batch-2',
      action: { type: 'file' as const, filePath: 'src/b.ts', content: 'b' },
    });

    onChange.mockClear();
    runner.markActionsComplete(['batch-1', 'batch-2']);

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(runner.actions.get()['batch-1']).toMatchObject({ status: 'complete', executed: true });
    expect(runner.actions.get()['batch-2']).toMatchObject({ status: 'complete', executed: true });
    expect(webcontainer.fs.writeFile).not.toHaveBeenCalled();
  });

  it('can mark a restored action complete without writing it', async () => {
    const webcontainer = {
      workdir: '/project',
      fs: {
        mkdir: vi.fn().mockResolvedValue(undefined),
        writeFile: vi.fn(),
      },
    } as unknown as WebContainer;

    const runner = new ActionRunner(Promise.resolve(webcontainer), () => ({}) as BoltShell);

    const action = {
      artifactId: 'artifact-1',
      messageId: 'message-1',
      actionId: 'action-3',
      action: { type: 'file' as const, filePath: 'src/App.tsx', content: 'export default function App() {}' },
    };

    runner.addAction(action);
    runner.markActionComplete('action-3');

    await Promise.resolve();

    expect(runner.actions.get()['action-3']).toMatchObject({ status: 'complete', executed: true });
    expect(webcontainer.fs.writeFile).not.toHaveBeenCalled();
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
