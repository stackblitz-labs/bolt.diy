import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { collectPerformanceInfo } from './debug-environment';
import { debugLogger } from './debugLogger';

vi.mock('./debug-environment', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./debug-environment')>()),
  collectAppInfo: vi.fn().mockResolvedValue({}),
  collectPerformanceInfo: vi.fn().mockReturnValue({}),
  collectSystemInfo: vi.fn().mockResolvedValue({}),
}));

vi.mock('~/lib/stores/logs', () => ({
  logStore: {
    getLogs: () => [{ timestamp: 'now', level: 'error', category: 'test', message: 'Project failed to start' }],
  },
}));

beforeEach(() => {
  debugLogger.updateConfig({ maxEntries: 4, captureNetwork: false, captureConsole: false, captureErrors: false });
  debugLogger.clearLogs();
});

afterEach(() => debugLogger.disableDebugMode());

it('passes the log store to the alert collector on the first export', async () => {
  const report = await debugLogger.generateDebugLog();

  expect(report.state.alerts).toEqual([{ type: 'error', title: 'Project failed to start', source: 'test' }]);
  expect(report.logs).toContainEqual(expect.objectContaining({ message: 'Project failed to start' }));
});

it('retains the most recent entries and keeps capture running when the buffer shrinks', async () => {
  debugLogger.enableDebugMode();
  debugLogger.captureUserAction('first');
  debugLogger.captureUserAction('second');
  debugLogger.captureUserAction('third');
  debugLogger.updateConfig({ maxEntries: 2 });
  debugLogger.captureUserAction('last');

  expect(debugLogger.getStatus()).toMatchObject({ capturing: true, enabled: true });
  expect((await debugLogger.generateDebugLog()).userActions.map(({ action }) => action)).toEqual(['third', 'last']);
});

it('turns off temporary capture when collecting a report fails', async () => {
  vi.mocked(collectPerformanceInfo).mockImplementationOnce(() => {
    throw new Error('Failed to collect performance data');
  });

  await expect(debugLogger.generateDebugLog()).rejects.toThrow('Failed to collect performance data');
  expect(debugLogger.getStatus()).toMatchObject({ capturing: false, enabled: false });
});
