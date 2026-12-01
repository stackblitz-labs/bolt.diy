import { useStore } from '@nanostores/react';
import * as RadixDialog from '@radix-ui/react-dialog';
import { useEffect, useMemo, useState, type ComponentType } from 'react';
import { AvatarDropdown } from './AvatarDropdown';
import { TAB_LABELS, TAB_ICONS, TAB_DESCRIPTIONS } from './constants';
import type { TabType, Profile } from './types';
import { TabTile } from '~/components/@settings/shared/components/TabTile';
import { useConnectionStatus } from '~/lib/hooks/useConnectionStatus';
import { useFeatures } from '~/lib/hooks/useFeatures';
import { useNotifications } from '~/lib/hooks/useNotifications';
import { profileStore } from '~/lib/stores/profile';
import { tabConfigurationStore, resetTabConfiguration } from '~/lib/stores/settings';
import { classNames } from '~/utils/classNames';

const tabLoaders = {
  profile: () => import('../tabs/profile/ProfileTab'),
  settings: () => import('../tabs/settings/SettingsTab'),
  notifications: () => import('../tabs/notifications/NotificationsTab'),
  features: () => import('../tabs/features/FeaturesTab'),
  data: () => import('../tabs/data/DataTab').then((module) => ({ default: module.DataTab })),
  'cloud-providers': () => import('../tabs/providers/cloud/CloudProvidersTab'),
  'local-providers': () => import('../tabs/providers/local/LocalProvidersTab'),
  connectors: () => import('../tabs/connectors/ConnectorsTab'),
  github: () => import('../tabs/github/GitHubTab'),
  gitlab: () => import('../tabs/gitlab/GitLabTab'),
  supabase: () => import('../tabs/supabase/SupabaseTab'),
  vercel: () => import('../tabs/vercel/VercelTab'),
  netlify: () => import('../tabs/netlify/NetlifyTab'),
  'event-logs': () => import('../tabs/event-logs/EventLogsTab').then((module) => ({ default: module.EventLogsTab })),
  mcp: () => import('../tabs/mcp/McpTab'),
  plugins: () => import('../tabs/plugins/PluginTab'),
} satisfies Record<TabType, () => Promise<{ default: ComponentType }>>;

const loadedTabs = new Map<TabType, ComponentType>();

function TabContent({ tab }: { tab: TabType }) {
  const [Tab, setTab] = useState(() => loadedTabs.get(tab));
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (Tab) {
      return undefined;
    }

    let mounted = true;

    // Commit the tab as soon as its module resolves so a fast load does not wait for Suspense.
    tabLoaders[tab]().then(
      ({ default: component }) => {
        loadedTabs.set(tab, component);

        if (mounted) {
          setTab(() => component);
        }
      },
      (error) => {
        console.error(`Failed to load settings tab "${tab}"`, error);

        if (mounted) {
          setFailed(true);
        }
      },
    );

    return () => {
      mounted = false;
    };
  }, [tab, Tab]);

  if (Tab) {
    return <Tab />;
  }

  if (failed) {
    return (
      <p role="alert" className="text-sm text-bolt-elements-textSecondary">
        Couldn’t load this section.
      </p>
    );
  }

  return (
    <p role="status" className="text-sm text-bolt-elements-textSecondary">
      Loading…
    </p>
  );
}

interface ControlPanelProps {
  open: boolean;
  onClose: () => void;
  initialTab?: TabType;
  onOpenDocs: () => void;
}

// Beta status for experimental features
const BETA_TABS = new Set<TabType>(['local-providers', 'mcp']);

const BetaLabel = () => (
  <div className="absolute top-2 right-2 px-1.5 py-0.5 rounded-full bg-purple-500/10 dark:bg-purple-500/20">
    <span className="text-[10px] font-medium text-purple-600 dark:text-purple-400">BETA</span>
  </div>
);

const NAV_GROUPS: { label: string; tabs: TabType[] }[] = [
  { label: 'Preferences', tabs: ['settings'] },
  { label: 'Account', tabs: ['profile', 'notifications'] },
  { label: 'Workspace', tabs: ['features', 'data', 'event-logs'] },
  { label: 'AI Providers', tabs: ['cloud-providers', 'local-providers'] },
  { label: 'Integrations', tabs: ['connectors', 'mcp'] },
  { label: 'Extensions', tabs: ['plugins'] },
];

export function ControlPanel({ open, initialTab, ...props }: ControlPanelProps) {
  return open ? <OpenControlPanel key={initialTab} initialTab={initialTab} {...props} /> : null;
}

function OpenControlPanel({ onClose, initialTab, onOpenDocs }: Omit<ControlPanelProps, 'open'>) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [hasVisitedCloudProviders, setHasVisitedCloudProviders] = useState(initialTab === 'cloud-providers');

  const tabConfiguration = useStore(tabConfigurationStore);
  const profile = useStore(profileStore) as Profile;
  const notificationsEnabled = profile?.preferences?.notifications !== false;

  // Status hooks
  const { hasNewFeatures, unviewedFeatures, acknowledgeAllFeatures } = useFeatures();
  const { hasUnreadNotifications, unreadNotifications, markAllAsRead } = useNotifications();
  const { hasConnectionIssues, currentIssue, acknowledgeIssue } = useConnectionStatus();

  const userTabs = tabConfiguration?.userTabs;

  useEffect(() => {
    if (!Array.isArray(userTabs)) {
      console.warn('Invalid tab configuration, resetting to defaults');
      resetTabConfiguration();
    }
  }, [userTabs]);

  const visibleTabs = useMemo(() => {
    if (!Array.isArray(userTabs)) {
      return [];
    }

    return userTabs
      .filter(
        (tab) =>
          tab?.id && tab.visible && tab.window === 'user' && (tab.id !== 'notifications' || notificationsEnabled),
      )
      .sort((a, b) => a.order - b.order);
  }, [userTabs, notificationsEnabled]);

  const getTabUpdateStatus = (tabId: TabType): boolean => {
    switch (tabId) {
      case 'features':
        return hasNewFeatures;
      case 'notifications':
        return hasUnreadNotifications;
      case 'connectors':
      case 'github':
      case 'gitlab':
      case 'supabase':
      case 'vercel':
      case 'netlify':
        return hasConnectionIssues;
      default:
        return false;
    }
  };

  const getStatusMessage = (tabId: TabType): string => {
    switch (tabId) {
      case 'features':
        return `${unviewedFeatures.length} new feature${unviewedFeatures.length === 1 ? '' : 's'} to explore`;
      case 'notifications':
        return `${unreadNotifications.length} unread notification${unreadNotifications.length === 1 ? '' : 's'}`;
      case 'connectors':
      case 'github':
      case 'gitlab':
      case 'supabase':
      case 'vercel':
      case 'netlify':
        return currentIssue === 'disconnected'
          ? 'Connection lost'
          : currentIssue === 'high-latency'
            ? 'High latency detected'
            : 'Connection issues detected';
      default:
        return '';
    }
  };

  const handleTabClick = (tabId: TabType) => {
    setActiveTab(tabId);

    if (tabId === 'cloud-providers') {
      setHasVisitedCloudProviders(true);
    }

    // Acknowledge notifications based on tab
    switch (tabId) {
      case 'features':
        acknowledgeAllFeatures();
        break;
      case 'notifications':
        markAllAsRead();
        break;
      case 'connectors':
      case 'github':
      case 'gitlab':
      case 'supabase':
      case 'vercel':
      case 'netlify':
        acknowledgeIssue();
        break;
    }
  };

  return (
    <RadixDialog.Root open onOpenChange={(nextOpen) => !nextOpen && onClose()}>
      <RadixDialog.Portal>
        <div className="fixed inset-0 z-[100] flex items-center justify-center">
          <RadixDialog.Overlay className="absolute inset-0 bg-black/70 dark:bg-black/80 backdrop-blur-sm" />
          <RadixDialog.Content
            aria-describedby={undefined}
            className="relative h-[90vh] w-[min(1440px,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-bolt-elements-borderColor bg-bolt-elements-background-depth-1 text-bolt-elements-textPrimary shadow-2xl outline-none"
          >
            <div className="relative z-10 flex h-full min-h-0">
              <aside className="flex w-[248px] shrink-0 flex-col border-r border-bolt-elements-borderColor bg-bolt-elements-background-depth-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="mx-4 mt-4 flex appearance-none items-center gap-2 border-0 border-b border-solid border-bolt-elements-borderColor bg-transparent px-2 pb-5 pt-2 text-left text-sm font-semibold text-bolt-elements-textPrimary hover:text-bolt-elements-item-contentAccent"
                >
                  <span className="i-ph:arrow-left w-4 h-4" /> Back to project
                </button>
                <nav className="min-h-0 flex-1 overflow-y-auto modern-scrollbar px-3 py-4">
                  {NAV_GROUPS.map((group) => (
                    <div key={group.label} className="mb-5">
                      <p className="mb-2 px-2 text-[11px] font-medium uppercase tracking-wide text-bolt-elements-textTertiary">
                        {group.label}
                      </p>
                      {group.tabs.map((tabId) => {
                        if (tabId === 'notifications' && !notificationsEnabled) {
                          return null;
                        }

                        const Icon = TAB_ICONS[tabId];
                        const selected = activeTab === tabId;

                        return (
                          <button
                            key={tabId}
                            onClick={() => handleTabClick(tabId)}
                            className={classNames(
                              'flex w-full appearance-none items-center gap-3 rounded-md border-0 px-2 py-2 text-left text-sm transition-colors',
                              selected
                                ? 'bg-bolt-elements-item-backgroundAccent text-bolt-elements-item-contentAccent'
                                : 'bg-transparent text-bolt-elements-textSecondary hover:bg-bolt-elements-item-backgroundActive hover:text-bolt-elements-textPrimary',
                            )}
                          >
                            <Icon className="h-4 w-4" /> {TAB_LABELS[tabId]}
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </nav>
                <div className="flex h-16 items-center border-t border-bolt-elements-borderColor px-3">
                  <AvatarDropdown onSelectTab={handleTabClick} onOpenDocs={onOpenDocs} />
                </div>
              </aside>
              <main className="min-w-0 flex-1 overflow-y-auto modern-scrollbar p-6 md:px-10 md:py-8">
                {activeTab ? (
                  <RadixDialog.Title className="sr-only">{TAB_LABELS[activeTab]}</RadixDialog.Title>
                ) : (
                  <div className="mx-auto max-w-5xl">
                    <RadixDialog.Title className="mb-1 text-2xl font-semibold text-bolt-elements-textPrimary">
                      Control Panel
                    </RadixDialog.Title>
                    <p className="mb-6 text-sm text-bolt-elements-textSecondary">
                      Manage your account, preferences, providers, and connected services.
                    </p>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {visibleTabs.map((tab) => (
                        <div key={tab.id} className="relative min-h-[160px]">
                          <TabTile
                            tab={tab}
                            onClick={() => handleTabClick(tab.id)}
                            hasUpdate={getTabUpdateStatus(tab.id)}
                            statusMessage={getStatusMessage(tab.id)}
                            description={TAB_DESCRIPTIONS[tab.id]}
                            className="h-full relative"
                          />
                          {BETA_TABS.has(tab.id) && <BetaLabel />}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                {activeTab && activeTab !== 'cloud-providers' && (
                  <div className="mx-auto max-w-5xl">
                    <TabContent key={activeTab} tab={activeTab} />
                  </div>
                )}
                {hasVisitedCloudProviders && (
                  <div
                    aria-hidden={activeTab !== 'cloud-providers'}
                    className={classNames('mx-auto max-w-5xl', activeTab !== 'cloud-providers' && 'hidden')}
                  >
                    <TabContent tab="cloud-providers" />
                  </div>
                )}
              </main>
            </div>
          </RadixDialog.Content>
        </div>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
