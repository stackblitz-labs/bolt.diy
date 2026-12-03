import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { collectPerformanceInfo } from './debug-environment';
import { debugLogger } from './debugLogger';

vi.mock('./debug-environment', () => ({
  collectAppInfo: vi.fn().mockResolvedValue({}),
  collectPerformanceInfo: vi.fn().mockReturnValue({}),
  collectStateInfo: vi.fn().mockReturnValue({}),
  collectSystemInfo: vi.fn().mockResolvedValue({}),
}));

beforeEach(() => {
  debugLogger.updateConfig({ maxEntries: 4, captureNetwork: false, captureConsole: false, captureErrors: false });
  debugLogger.clearLogs();
});

afterEach(() => debugLogger.disableDebugMode());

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
