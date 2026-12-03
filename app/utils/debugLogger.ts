import { CircularBuffer } from './circular-buffer';
import { collectAppInfo, collectPerformanceInfo, collectStateInfo, collectSystemInfo } from './debug-environment';
import {
  createDebugSummary,
  type DebugLogData,
  type ErrorEntry,
  type LogEntry,
  type NetworkEntry,
  type TerminalEntry,
  type UserActionEntry,
} from './debug-report';
import { downloadBlob } from './downloadBlob';
import { logger, setDebugLogCapture } from './logger';
export type {
  AppInfo,
  DebugLogData,
  ErrorEntry,
  LogEntry,
  NetworkEntry,
  PerformanceEntry,
  StateEntry,
  SystemInfo,
  TerminalEntry,
  UserActionEntry,
} from './debug-report';

// Lazy loading keeps the debug logger independent of the log store at startup.
type DebugLogStore = typeof import('~/lib/stores/logs').logStore;

let logStore: DebugLogStore | undefined;
let pendingLogStore: Promise<DebugLogStore | undefined> | undefined;

function loadLogStore() {
  pendingLogStore ??= import('~/lib/stores/logs')
    .then(({ logStore: store }) => {
      logStore = store;
      return store;
    })
    .catch(() => {
      pendingLogStore = undefined;
      return undefined;
    });

  return pendingLogStore;
}

function getLogStore() {
  if (!logStore && typeof window !== 'undefined') {
    void loadLogStore();
  }

  return logStore;
}

// Configuration interface for debug logger
export interface DebugLoggerConfig {
  enabled: boolean;
  maxEntries: number;
  captureConsole: boolean;
  captureNetwork: boolean;
  captureErrors: boolean;
  debounceTerminal: number; // ms
}

class DebugLogger {
  private _logs: CircularBuffer<LogEntry>;
  private _errors: CircularBuffer<ErrorEntry>;
  private _networkRequests: CircularBuffer<NetworkEntry>;
  private _userActions: CircularBuffer<UserActionEntry>;
  private _terminalLogs: CircularBuffer<TerminalEntry>;
  private _config: DebugLoggerConfig;
  private _isCapturing = false;
  private _isInitialized = false;

  // Store original functions
  private _originalConsoleLog: typeof console.log;
  private _originalConsoleError: typeof console.error;
  private _originalConsoleWarn: typeof console.warn;
  private _originalFetch: typeof window.fetch | null = null;

  // Store bound event handlers for proper cleanup
  private _boundErrorHandler: (event: ErrorEvent) => void;
  private _boundRejectionHandler: (event: PromiseRejectionEvent) => void;
  private _boundUnloadHandler: () => void;

  // Debouncing for terminal logs
  private _terminalLogQueue: TerminalEntry[] = [];
  private _terminalLogTimer: NodeJS.Timeout | null = null;

  // Helper for JSON replacer with seen tracking
  private _seenObjects = new WeakSet();

  constructor(config: Partial<DebugLoggerConfig> = {}) {
    // Default configuration
    this._config = {
      enabled: false, // Start disabled for performance
      maxEntries: 1000,
      captureConsole: true,
      captureNetwork: true,
      captureErrors: true,
      debounceTerminal: 100,
      ...config,
    };

    // Initialize circular buffers
    this._logs = new CircularBuffer<LogEntry>(this._config.maxEntries);
    this._errors = new CircularBuffer<ErrorEntry>(this._config.maxEntries);
    this._networkRequests = new CircularBuffer<NetworkEntry>(this._config.maxEntries);
    this._userActions = new CircularBuffer<UserActionEntry>(this._config.maxEntries);
    this._terminalLogs = new CircularBuffer<TerminalEntry>(this._config.maxEntries);

    // Store original functions
    this._originalConsoleLog = console.log;
    this._originalConsoleError = console.error;
    this._originalConsoleWarn = console.warn;

    // Bind event handlers once to prevent memory leaks
    this._boundErrorHandler = this._handleError.bind(this);
    this._boundRejectionHandler = this._handleUnhandledRejection.bind(this);
    this._boundUnloadHandler = this._cleanup.bind(this);

    // Setup cleanup on page unload
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', this._boundUnloadHandler);
    }
  }

  // Initialize the debug logger (lazy initialization for performance)
  initialize(): void {
    if (this._isInitialized) {
      return;
    }

    try {
      // Only initialize if we're in a browser environment
      if (typeof window === 'undefined') {
        return;
      }

      this._isInitialized = true;

      // Start capturing if enabled
      if (this._config.enabled) {
        this.startCapture();
      }

      logger.info('Debug logger initialized');
    } catch (error) {
      logger.error('Failed to initialize debug logger:', error);
    }
  }

  startCapture(): void {
    if (this._isCapturing) {
      return;
    }

    try {
      this._isCapturing = true;
      this._config.enabled = true;

      if (this._config.captureConsole) {
        this._interceptConsole();
      }

      if (this._config.captureErrors) {
        this._interceptErrors();
      }

      if (this._config.captureNetwork) {
        this._interceptNetwork();
      }

      logger.info('Debug logging started');
    } catch (error) {
      logger.error('Failed to start debug capture:', error);
      this._isCapturing = false;
    }
  }

  stopCapture(): void {
    if (!this._isCapturing) {
      return;
    }

    try {
      this._isCapturing = false;
      this._config.enabled = false;

      this._restoreConsole();
      this._restoreErrors();
      this._restoreNetwork();

      // Clear terminal log timer
      if (this._terminalLogTimer) {
        clearTimeout(this._terminalLogTimer);
        this._terminalLogTimer = null;
        this._flushTerminalLogs();
      }

      logger.info('Debug logging stopped');
    } catch (error) {
      logger.error('Failed to stop debug capture:', error);
    }
  }

  // Public method to enable debug logging on demand
  enableDebugMode(): void {
    this._config.enabled = true;

    if (!this._isInitialized) {
      this.initialize();
    } else if (!this._isCapturing) {
      this.startCapture();
    }
  }

  // Public method to disable debug logging
  disableDebugMode(): void {
    this._config.enabled = false;
    this.stopCapture();
  }

  // Get current status
  getStatus(): { initialized: boolean; capturing: boolean; enabled: boolean } {
    return {
      initialized: this._isInitialized,
      capturing: this._isCapturing,
      enabled: this._config.enabled,
    };
  }

  // Update configuration
  updateConfig(newConfig: Partial<DebugLoggerConfig>): void {
    const wasCapturing = this._isCapturing;
    const previousCapacity = this._config.maxEntries;
    const config = { ...this._config, ...newConfig };

    if (!Number.isInteger(config.maxEntries) || config.maxEntries <= 0) {
      config.maxEntries = previousCapacity;
    }

    if (wasCapturing) {
      this.stopCapture();
    }

    this._config = config;

    if (config.maxEntries !== previousCapacity) {
      for (const buffer of [this._logs, this._errors, this._networkRequests, this._userActions, this._terminalLogs]) {
        buffer.resize(config.maxEntries);
      }
    }

    if (wasCapturing && this._config.enabled) {
      this.startCapture();
    }
  }

  // Cleanup method
  private _cleanup(): void {
    this.stopCapture();

    if (typeof window !== 'undefined') {
      window.removeEventListener('beforeunload', this._boundUnloadHandler);
    }
  }

  private _interceptConsole(): void {
    const self = this;

    console.log = function (...args: any[]) {
      self.captureLog('info', undefined, args);
      self._originalConsoleLog.apply(console, args);
    };

    console.error = function (...args: any[]) {
      self.captureLog('error', undefined, args);
      self._originalConsoleError.apply(console, args);
    };

    console.warn = function (...args: any[]) {
      self.captureLog('warn', undefined, args);
      self._originalConsoleWarn.apply(console, args);
    };
  }

  private _restoreConsole(): void {
    console.log = this._originalConsoleLog;
    console.error = this._originalConsoleError;
    console.warn = this._originalConsoleWarn;
  }

  private _interceptErrors(): void {
    try {
      window.addEventListener('error', this._boundErrorHandler);
      window.addEventListener('unhandledrejection', this._boundRejectionHandler);
    } catch (error) {
      logger.error('Failed to intercept errors:', error);
    }
  }

  private _restoreErrors(): void {
    try {
      window.removeEventListener('error', this._boundErrorHandler);
      window.removeEventListener('unhandledrejection', this._boundRejectionHandler);
    } catch (error) {
      logger.error('Failed to restore error handlers:', error);
    }
  }

  private _interceptNetwork(): void {
    try {
      // Store original fetch if not already stored
      if (!this._originalFetch && typeof window !== 'undefined') {
        this._originalFetch = window.fetch;
      }

      if (!this._originalFetch) {
        return;
      }

      const originalFetch = this._originalFetch;
      const self = this;

      window.fetch = async function (...args: Parameters<typeof fetch>) {
        // Quick path for non-capturing mode
        if (!self._isCapturing) {
          return originalFetch.apply(this, args);
        }

        const startTime = performance.now();
        const [resource, config] = args;

        try {
          const response = await originalFetch.apply(this, args);
          const duration = Math.round(performance.now() - startTime);

          // Only capture if still capturing (could have changed during request)
          if (self._isCapturing) {
            self.captureNetworkRequest({
              timestamp: new Date().toISOString(),
              method: config?.method || 'GET',
              url: typeof resource === 'string' ? resource : (resource as Request).url,
              status: response.status,
              duration,
            });
          }

          return response;
        } catch (error) {
          const duration = Math.round(performance.now() - startTime);

          if (self._isCapturing) {
            self.captureNetworkRequest({
              timestamp: new Date().toISOString(),
              method: config?.method || 'GET',
              url: typeof resource === 'string' ? resource : (resource as Request).url,
              duration,
              error: error instanceof Error ? error.message : 'Network error',
            });
          }

          throw error;
        }
      };
    } catch (error) {
      logger.error('Failed to intercept network requests:', error);
    }
  }

  private _restoreNetwork(): void {
    try {
      if (this._originalFetch && typeof window !== 'undefined') {
        window.fetch = this._originalFetch;
      }
    } catch (error) {
      logger.error('Failed to restore network fetch:', error);
    }
  }

  private _handleError(event: ErrorEvent): void {
    this.captureError({
      timestamp: new Date().toISOString(),
      type: 'javascript',
      message: event.message,
      stack: event.error?.stack,
      url: event.filename,
      line: event.lineno,
      column: event.colno,
      userAgent: navigator.userAgent,
    });
  }

  private _handleUnhandledRejection(event: PromiseRejectionEvent): void {
    this.captureError({
      timestamp: new Date().toISOString(),
      type: 'javascript',
      message: event.reason?.message || 'Unhandled promise rejection',
      stack: event.reason?.stack,
      userAgent: navigator.userAgent,
    });
  }

  captureLog(level: LogEntry['level'], scope?: string, args: any[] = []): void {
    if (!this._isCapturing) {
      return;
    }

    try {
      const entry: LogEntry = {
        timestamp: new Date().toISOString(),
        level,
        scope,

        /* Lazy stringification - only convert to string when needed */
        message: this._formatMessage(args),
        data: args.length === 1 && typeof args[0] === 'object' ? args[0] : undefined,
      };

      this._logs.push(entry);
    } catch (error) {
      // Fallback - don't let logging errors break the app
      console.error('Debug logger failed to capture log:', error);
    }
  }

  private _formatMessage(args: any[]): string {
    this._seenObjects = new WeakSet(); // Reset for each message

    return args
      .map((arg) => {
        if (typeof arg === 'object' && arg !== null) {
          try {
            // Prevent circular reference errors and limit depth
            return JSON.stringify(arg, this._jsonReplacer.bind(this), 2);
          } catch {
            return '[Object]';
          }
        }

        return String(arg);
      })
      .join(' ');
  }

  private _jsonReplacer(_key: string, value: any): any {
    // Prevent circular references and limit object depth
    if (typeof value === 'object' && value !== null) {
      if (this._seenObjects.has(value)) {
        return '[Circular]';
      }

      this._seenObjects.add(value);
    }

    return value;
  }

  captureError(error: ErrorEntry): void {
    try {
      this._errors.push(error);
    } catch (err) {
      console.error('Debug logger failed to capture error:', err);
    }
  }

  captureNetworkRequest(request: NetworkEntry): void {
    try {
      this._networkRequests.push(request);
    } catch (error) {
      console.error('Debug logger failed to capture network request:', error);
    }
  }

  captureUserAction(action: string, target?: string, data?: any): void {
    if (!this._isCapturing) {
      return;
    }

    try {
      const entry: UserActionEntry = {
        timestamp: new Date().toISOString(),
        action,
        target,
        data,
      };

      this._userActions.push(entry);
    } catch (error) {
      console.error('Debug logger failed to capture user action:', error);
    }
  }

  captureTerminalLog(entry: TerminalEntry): void {
    try {
      // Debounce terminal logs to prevent spam
      if (this._config.debounceTerminal > 0) {
        this._terminalLogQueue.push(entry);

        if (this._terminalLogTimer) {
          clearTimeout(this._terminalLogTimer);
        }

        this._terminalLogTimer = setTimeout(() => {
          this._flushTerminalLogs();
        }, this._config.debounceTerminal);
      } else {
        this._terminalLogs.push(entry);
      }
    } catch (error) {
      console.error('Debug logger failed to capture terminal log:', error);
    }
  }

  private _flushTerminalLogs(): void {
    try {
      while (this._terminalLogQueue.length > 0) {
        const entry = this._terminalLogQueue.shift();

        if (entry) {
          this._terminalLogs.push(entry);
        }
      }
      this._terminalLogTimer = null;
    } catch (error) {
      console.error('Debug logger failed to flush terminal logs:', error);
    }
  }

  async generateDebugLog(): Promise<DebugLogData> {
    const wasEnabled = this._config.enabled;

    try {
      if (!wasEnabled) {
        this.enableDebugMode();
      }

      // Flush any pending terminal logs
      if (this._terminalLogTimer) {
        clearTimeout(this._terminalLogTimer);
        this._flushTerminalLogs();
      }

      const [systemInfo, appInfo, performanceInfo, state] = await Promise.all([
        collectSystemInfo(),
        collectAppInfo(),
        Promise.resolve(collectPerformanceInfo()),
        Promise.resolve(collectStateInfo(getLogStore())),
      ]);

      // Get logs from logStore with proper error handling
      const logStoreLogs = await this._getLogStoreLogs();

      const debugData: DebugLogData = {
        timestamp: new Date().toISOString(),
        sessionId: this._generateSessionId(),
        systemInfo,
        appInfo,
        logs: [...this._logs.toArray(), ...logStoreLogs],
        errors: this._errors.toArray(),
        networkRequests: this._networkRequests.toArray(),
        performance: performanceInfo,
        state,
        userActions: this._userActions.toArray(),
        terminalLogs: this._terminalLogs.toArray(),
      };

      return debugData;
    } catch (error) {
      logger.error('Failed to generate debug log:', error);
      throw error;
    } finally {
      if (!wasEnabled) {
        this.disableDebugMode();
      }
    }
  }

  private async _getLogStoreLogs(): Promise<LogEntry[]> {
    try {
      const store = logStore ?? (await loadLogStore());
      const logs = store?.getLogs() ?? [];

      return logs.slice(0, 500).map((log) => ({
        timestamp: log.timestamp,
        level: log.level as LogEntry['level'],
        scope: log.category,
        message: log.message,
        data: log.details,
      }));
    } catch (error) {
      logger.warn('Failed to get logStore logs:', error);
      return [];
    }
  }

  private _generateSessionId(): string {
    return `session_${Date.now()}_${Math.random().toString(36).substring(2, 11)}`;
  }

  clearLogs(): void {
    try {
      this._logs.clear();
      this._errors.clear();
      this._networkRequests.clear();
      this._userActions.clear();
      this._terminalLogs.clear();

      // Clear any pending terminal logs
      this._terminalLogQueue = [];

      if (this._terminalLogTimer) {
        clearTimeout(this._terminalLogTimer);
        this._terminalLogTimer = null;
      }

      logger.info('Debug logs cleared');
    } catch (error) {
      logger.error('Failed to clear logs:', error);
    }
  }

  // Get current memory usage statistics
  getMemoryStats(): {
    logs: number;
    errors: number;
    networkRequests: number;
    userActions: number;
    terminalLogs: number;
    total: number;
  } {
    const stats = {
      logs: this._logs.getSize(),
      errors: this._errors.getSize(),
      networkRequests: this._networkRequests.getSize(),
      userActions: this._userActions.getSize(),
      terminalLogs: this._terminalLogs.getSize(),
      total: 0,
    };

    stats.total = stats.logs + stats.errors + stats.networkRequests + stats.userActions + stats.terminalLogs;

    return stats;
  }
}

// Export singleton instance with default configuration
export const debugLogger = new DebugLogger({
  enabled: false, // Start disabled for performance
  maxEntries: 1000,
  captureConsole: true,
  captureNetwork: true,
  captureErrors: true,
  debounceTerminal: 100,
});

// Helper function to download debug log
export async function downloadDebugLog(filename?: string): Promise<void> {
  try {
    const debugData = await debugLogger.generateDebugLog();

    // Create a formatted summary
    const summary = createDebugSummary(debugData);
    const fullContent = `${summary}\n\n=== DETAILED DEBUG DATA ===\n\n${JSON.stringify(debugData, null, 2)}`;

    const blob = new Blob([fullContent], { type: 'text/plain' });
    downloadBlob(blob, filename || 'bolt-debug-' + new Date().toISOString().split('T')[0] + '.txt');

    logger.info('Debug log downloaded successfully');
  } catch (error) {
    logger.error('Failed to download debug log:', error);
  }
}

// Utility functions for capturing additional data
export function captureTerminalLog(
  content: string,
  type: 'input' | 'output' | 'error' = 'output',
  command?: string,
): void {
  // Only capture if content is meaningful (not just whitespace or control characters)
  if (!content || content.trim().length === 0) {
    return;
  }

  try {
    debugLogger.captureTerminalLog({
      timestamp: new Date().toISOString(),
      type,
      content: content.trim(),
      command,
    });
  } catch (error) {
    console.error('Failed to capture terminal log:', error);
  }
}

export function captureUserAction(action: string, target?: string, data?: any): void {
  try {
    debugLogger.captureUserAction(action, target, data);
  } catch (error) {
    console.error('Failed to capture user action:', error);
  }
}

export function getDebugLogger(): DebugLogger {
  return debugLogger;
}

// Utility function to enable debug mode on demand
export function enableDebugMode(): void {
  debugLogger.enableDebugMode();
}

// Utility function to disable debug mode
export function disableDebugMode(): void {
  debugLogger.disableDebugMode();
}

// Utility function to get debug logger status
export function getDebugStatus(): { initialized: boolean; capturing: boolean; enabled: boolean } {
  return debugLogger.getStatus();
}

// Utility function to update debug configuration
export function updateDebugConfig(config: Partial<DebugLoggerConfig>): void {
  debugLogger.updateConfig(config);
}

// Initialize debug logger when this module is imported
if (typeof window !== 'undefined') {
  setDebugLogCapture((level, scope, messages) => debugLogger.captureLog(level, scope, messages));

  // Defer initialization to avoid blocking
  setTimeout(() => {
    debugLogger.initialize();
  }, 0);
}
