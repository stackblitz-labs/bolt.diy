export interface DebugLogData {
  timestamp: string;
  sessionId: string;
  systemInfo: SystemInfo;
  appInfo: AppInfo;
  logs: LogEntry[];
  errors: ErrorEntry[];
  networkRequests: NetworkEntry[];
  performance: PerformanceEntry;
  state: StateEntry;
  userActions: UserActionEntry[];
  terminalLogs: TerminalEntry[];
}

export interface SystemInfo {
  platform: string;
  userAgent: string;
  screenResolution: string;
  viewportSize: string;
  isMobile: boolean;
  timezone: string;
  language: string;
  cookiesEnabled: boolean;
  localStorageEnabled: boolean;
  sessionStorageEnabled: boolean;
}

export interface AppInfo {
  version: string;
  buildTime: string;
  currentModel: string;
  currentProvider: string;
  projectType: string;
  workbenchView: string;
  hasActivePreview: boolean;
  unsavedFiles: number;
  workbenchState?: {
    currentView: string;
    showWorkbench: boolean;
    showTerminal: boolean;
    artifactsCount: number;
    filesCount: number;
    unsavedFiles: number;
    hasActivePreview: boolean;
  };
  gitInfo?: {
    branch: string;
    commit: string;
    isDirty: boolean;
    remoteUrl?: string;
    lastCommit?: {
      message: string;
      date: string;
      author: string;
    };
  };
}

export interface LogEntry {
  timestamp: string;
  level: 'trace' | 'debug' | 'info' | 'warn' | 'error';
  scope?: string;
  message: string;
  data?: any;
}

export interface ErrorEntry {
  timestamp: string;
  type: 'javascript' | 'react' | 'terminal' | 'network' | 'unknown';
  message: string;
  stack?: string;
  url?: string;
  line?: number;
  column?: number;
  userAgent?: string;
  context?: any;
}

export interface NetworkEntry {
  timestamp: string;
  method: string;
  url: string;
  status?: number;
  duration?: number;
  requestSize?: number;
  responseSize?: number;
  error?: string;
}

export interface PerformanceEntry {
  navigationStart: number;
  loadTime: number;
  domContentLoaded: number;
  firstPaint?: number;
  firstContentfulPaint?: number;
  memoryUsage?: {
    used: number;
    total: number;
    limit: number;
  };
  timing: any; // Using any instead of deprecated PerformanceTiming
}

export interface StateEntry {
  currentView: string;
  showWorkbench: boolean;
  showTerminal: boolean;
  artifactsCount: number;
  filesCount: number;
  alerts: Array<{
    type: string;
    title: string;
    source?: string;
  }>;
}

export interface UserActionEntry {
  timestamp: string;
  action: string;
  target?: string;
  data?: any;
}

export interface TerminalEntry {
  timestamp: string;
  type: 'input' | 'output' | 'error';
  content: string;
  command?: string;
}

// Create a human-readable summary of the debug data
export function createDebugSummary(data: DebugLogData): string {
  const summary = [
    '=== BOLT DIY DEBUG LOG SUMMARY ===',
    `Generated: ${new Date(data.timestamp).toLocaleString()}`,
    `Session ID: ${data.sessionId}`,
    '',
    '=== SYSTEM INFORMATION ===',
    `Platform: ${data.systemInfo.platform}`,
    `Browser: ${data.systemInfo.userAgent.split(' ').slice(0, 2).join(' ')}`,
    `Screen: ${data.systemInfo.screenResolution}`,
    `Mobile: ${data.systemInfo.isMobile ? 'Yes' : 'No'}`,
    `Timezone: ${data.systemInfo.timezone}`,
    '',
    '=== APPLICATION INFORMATION ===',
    `Version: ${data.appInfo.version}`,
    `Current Model: ${data.appInfo.currentModel}`,
    `Current Provider: ${data.appInfo.currentProvider}`,
    `Project Type: ${data.appInfo.projectType}`,
    `Workbench View: ${data.appInfo.workbenchView}`,
    `Active Preview: ${data.appInfo.hasActivePreview ? 'Yes' : 'No'}`,
    `Unsaved Files: ${data.appInfo.unsavedFiles}`,
    '',
    '=== GIT INFORMATION ===',
    data.appInfo.gitInfo
      ? [
          `Branch: ${data.appInfo.gitInfo.branch}`,
          `Commit: ${data.appInfo.gitInfo.commit.substring(0, 8)}`,
          `Working Directory: ${data.appInfo.gitInfo.isDirty ? 'Dirty' : 'Clean'}`,
          data.appInfo.gitInfo.remoteUrl ? `Remote: ${data.appInfo.gitInfo.remoteUrl}` : '',
          data.appInfo.gitInfo.lastCommit
            ? `Last Commit: ${data.appInfo.gitInfo.lastCommit.message.substring(0, 50)}...`
            : '',
        ]
          .filter(Boolean)
          .join('\n')
      : 'Git information not available',
    '',
    '=== SESSION STATISTICS ===',
    `Total Logs: ${data.logs.length}`,
    `Errors: ${data.errors.length}`,
    `Network Requests: ${data.networkRequests.length}`,
    `User Actions: ${data.userActions.length}`,
    `Terminal Logs: ${data.terminalLogs.length}`,
    '',
    '=== RECENT ALERTS ===',
    ...data.state.alerts.slice(0, 5).map((alert) => `${alert.type.toUpperCase()}: ${alert.title}`),
    '',
    '=== PERFORMANCE ===',
    `Page Load Time: ${data.performance.loadTime}ms`,
    `DOM Content Loaded: ${data.performance.domContentLoaded}ms`,
    data.performance.memoryUsage
      ? `Memory Usage: ${(data.performance.memoryUsage.used / 1024 / 1024).toFixed(2)} MB`
      : 'Memory Usage: N/A',
    '',
    '=== WORKBENCH STATE ===',
    `Current View: ${data.state.currentView}`,
    `Show Workbench: ${data.state.showWorkbench}`,
    `Show Terminal: ${data.state.showTerminal}`,
    `Artifacts: ${data.state.artifactsCount}`,
    `Files: ${data.state.filesCount}`,
  ];

  return summary.join('\n');
}
