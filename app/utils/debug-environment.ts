import { DEFAULT_MODEL, PROVIDER_LIST } from './constants';
import type { AppInfo, PerformanceEntry, StateEntry, SystemInfo } from './debug-report';
import { isMobile } from './mobile';
import { isLinux, isMac, isWindows } from './os';

type DebugLogStore = Pick<typeof import('~/lib/stores/logs').logStore, 'getLogs'>;

export async function collectSystemInfo(): Promise<SystemInfo> {
  let platform = 'Unknown';

  if (isMac) {
    platform = 'macOS';
  } else if (isWindows) {
    platform = 'Windows';
  } else if (isLinux) {
    platform = 'Linux';
  }

  return {
    platform,
    userAgent: navigator.userAgent,
    screenResolution: `${screen.width}x${screen.height}`,
    viewportSize: `${window.innerWidth}x${window.innerHeight}`,
    isMobile: isMobile(),
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    language: navigator.language,
    cookiesEnabled: navigator.cookieEnabled,
    localStorageEnabled: canWriteStorage(() => localStorage),
    sessionStorageEnabled: canWriteStorage(() => sessionStorage),
  };
}

export async function collectAppInfo(): Promise<AppInfo> {
  const workbenchInfo = readWorkbenchState();

  return {
    version: getAppVersion(),
    buildTime: new Date().toISOString(),
    currentModel: readLocalSetting('bolt_current_model', DEFAULT_MODEL),
    currentProvider: readLocalSetting('bolt_current_provider', PROVIDER_LIST[0]?.name || 'unknown'),
    projectType: readLocalSetting('bolt_project_type', 'unknown'),
    workbenchView: workbenchInfo.currentView,
    hasActivePreview: workbenchInfo.hasActivePreview,
    unsavedFiles: workbenchInfo.unsavedFiles,
    workbenchState: workbenchInfo,
    gitInfo: await getGitInfo(),
  };
}

function getAppVersion(): string {
  try {
    // Try to get version from environment or default
    return import.meta.env?.VITE_APP_VERSION || '1.0.0';
  } catch {
    return '1.0.0';
  }
}

function readLocalSetting(key: string, fallback: string): string {
  try {
    return typeof window === 'undefined' ? fallback : localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

async function getGitInfo(): Promise<AppInfo['gitInfo']> {
  try {
    // Try to fetch git info from existing API endpoint
    const response = await fetch('/api/system/git-info');

    if (response.ok) {
      const gitInfo = await response.json();

      // Transform the API response to match our interface
      const gitInfoTyped = gitInfo as any;

      // Type assertion for API response
      return {
        branch: gitInfoTyped.local?.branch || 'unknown',
        commit: gitInfoTyped.local?.commitHash || 'unknown',
        isDirty: false, // The existing API doesn't provide this info
        remoteUrl: gitInfoTyped.local?.remoteUrl,
        lastCommit: gitInfoTyped.local
          ? {
              message: 'Latest commit',
              date: gitInfoTyped.local.commitTime,
              author: gitInfoTyped.local.author,
            }
          : undefined,
      };
    }
  } catch {
    // API not available, try client-side fallback
    console.warn('Git info API not available, using fallback');
  }

  // Fallback: try to get basic git info from localStorage or known values
  return getGitInfoFallback();
}

function getGitInfoFallback(): AppInfo['gitInfo'] {
  try {
    // Try to get from localStorage (could be set by the app)
    const stored = localStorage.getItem('bolt_git_info');

    if (stored) {
      return JSON.parse(stored);
    }

    // Try to get from environment/build variables
    const branch = import.meta.env?.VITE_GIT_BRANCH || 'unknown';
    const commit = import.meta.env?.VITE_GIT_COMMIT || 'unknown';

    return {
      branch,
      commit,
      isDirty: false, // Assume clean if we don't know
    };
  } catch {
    return {
      branch: 'unknown',
      commit: 'unknown',
      isDirty: false,
    };
  }
}

export function collectPerformanceInfo(): PerformanceEntry {
  const timing = performance.timing as any;
  const paintEntries = performance.getEntriesByType('paint');

  return {
    navigationStart: timing.navigationStart,
    loadTime: timing.loadEventEnd - timing.navigationStart,
    domContentLoaded: timing.domContentLoadedEventEnd - timing.navigationStart,
    firstPaint: paintEntries.find((entry) => entry.name === 'first-paint')?.startTime,
    firstContentfulPaint: paintEntries.find((entry) => entry.name === 'first-contentful-paint')?.startTime,
    memoryUsage: (performance as any).memory
      ? {
          used: (performance as any).memory.usedJSHeapSize,
          total: (performance as any).memory.totalJSHeapSize,
          limit: (performance as any).memory.jsHeapSizeLimit,
        }
      : undefined,
    timing,
  };
}

export function collectStateInfo(store?: DebugLogStore): StateEntry {
  let alerts: StateEntry['alerts'] = [];

  // Get recent alerts from logStore
  if (store) {
    try {
      const logs = store.getLogs?.() || [];
      alerts = logs
        .filter((log: any) => ['error', 'warning'].includes(log.level))
        .slice(0, 10)
        .map((log: any) => ({
          type: log.level,
          title: log.message.substring(0, 100),
          source: log.category,
        }));
    } catch {
      // Ignore errors
    }
  }

  const workbenchState = readWorkbenchState();

  return {
    currentView: workbenchState.currentView,
    showWorkbench: workbenchState.showWorkbench,
    showTerminal: workbenchState.showTerminal,
    artifactsCount: workbenchState.artifactsCount,
    filesCount: workbenchState.filesCount,
    alerts,
  };
}

function canWriteStorage(getStorage: () => Storage): boolean {
  try {
    const storage = getStorage();
    const key = 'bolt_debug_storage_probe';
    const previousValue = storage.getItem(key);
    storage.setItem(key, '1');

    if (previousValue === null) {
      storage.removeItem(key);
    } else {
      storage.setItem(key, previousValue);
    }

    return true;
  } catch {
    return false;
  }
}

function readWorkbenchState(): NonNullable<AppInfo['workbenchState']> {
  let workbenchState = {
    currentView: 'code',
    showWorkbench: false,
    showTerminal: true,
    artifactsCount: 0,
    filesCount: 0,
    unsavedFiles: 0,
    hasActivePreview: false,
  };

  // Try to get workbench information
  try {
    if (typeof window !== 'undefined') {
      // Access stores if available
      const workbenchStore = (window as any).__bolt_workbench_store;

      if (workbenchStore) {
        const state = workbenchStore.get?.() || {};
        workbenchState = {
          currentView: state.currentView || 'code',
          showWorkbench: state.showWorkbench || false,
          showTerminal: state.showTerminal !== undefined ? state.showTerminal : true,
          artifactsCount: Object.keys(state.artifacts || {}).length,
          filesCount: Object.keys(state.files || {}).length,
          unsavedFiles: state.unsavedFiles?.size || 0,
          hasActivePreview: (state.previews || []).length > 0,
        };
      }
    }
  } catch {
    // Ignore errors when accessing stores
  }

  return workbenchState;
}
