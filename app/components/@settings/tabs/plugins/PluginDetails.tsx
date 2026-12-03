import { Blocks, ChevronLeft, Download, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react';
import { buttonClass, CategoryPill, ErrorMessage, inputClass, primaryButtonClass } from './plugin-ui';
import { getPluginToolName } from '~/lib/plugins/adapters';
import type { InstalledPlugin, PluginLog } from '~/lib/plugins/database';
import type { PluginManifest } from '~/lib/plugins/schema';
import { classNames } from '~/utils/classNames';

export type DetailTab = 'overview' | 'settings' | 'permissions' | 'logs';
export function PluginDetails({
  manifest,
  installed,
  detailTab,
  setDetailTab,
  onBack,
  logs,
  busy,
  onEnabled,
  onUninstall,
  onRollback,
  onConfiguration,
  onToolEnabled,
  onUpdate,
  onInstall,
  error,
}: {
  manifest: PluginManifest;
  installed?: InstalledPlugin;
  detailTab: DetailTab;
  setDetailTab: (tab: DetailTab) => void;
  onBack: () => void;
  logs: PluginLog[];
  busy: boolean;
  onEnabled: (enabled: boolean) => void;
  onUninstall: () => void;
  onRollback: () => void;
  onConfiguration: (configuration: Record<string, string | boolean | number>) => void;
  onToolEnabled: (tool: PluginManifest['tools'][number], enabled: boolean) => void;
  onUpdate?: () => void;
  onInstall?: () => void;
  error: string | null;
}) {
  const versions = installed?.previous
    ? [manifest.version, (installed.previous.manifest as PluginManifest).version]
    : [manifest.version];

  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex appearance-none items-center gap-1 rounded-md border-0 bg-transparent px-2 py-1 text-sm font-medium text-bolt-elements-textSecondary transition-colors hover:text-bolt-elements-textPrimary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
      >
        <ChevronLeft className="h-4 w-4" /> {installed ? 'Installed Plugins' : 'Marketplace'}
      </button>
      <header className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-bolt-elements-borderColor bg-bolt-elements-background-depth-2 p-5">
        <div className="flex gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-purple-500/10 text-purple-400">
            <Blocks className="h-7 w-7" />
          </span>
          <div>
            <h2 className="text-xl font-semibold text-bolt-elements-textPrimary">{manifest.name}</h2>
            <p className="mt-1 text-sm text-bolt-elements-textSecondary">
              Version {manifest.version} · {manifest.publisher}
            </p>
            <p className="mt-2 max-w-2xl text-sm text-bolt-elements-textSecondary">{manifest.description}</p>
          </div>
        </div>
        {installed && (
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-sm text-bolt-elements-textSecondary">
              <span>{installed.enabled ? 'Enabled' : 'Disabled'}</span>
              <input
                type="checkbox"
                checked={installed.enabled}
                disabled={busy}
                aria-label={`${installed.enabled ? 'Disable' : 'Enable'} ${manifest.name}`}
                onChange={(event) => onEnabled(event.target.checked)}
                className="h-4 w-4 accent-purple-500"
              />
            </label>
            <button type="button" onClick={onUninstall} disabled={busy} className={buttonClass}>
              <Trash2 className="h-4 w-4" /> Uninstall
            </button>
          </div>
        )}
      </header>
      <nav
        aria-label="Plugin details"
        className="flex gap-2 overflow-x-auto border-b border-bolt-elements-borderColor pb-2"
      >
        {(['overview', 'settings', 'permissions', 'logs'] as const).map((tab) => (
          <button
            type="button"
            key={tab}
            onClick={() => setDetailTab(tab)}
            aria-current={detailTab === tab ? 'page' : undefined}
            className={classNames(
              'appearance-none rounded-lg border px-3 py-1.5 text-sm font-medium capitalize transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500',
              detailTab === tab
                ? 'border-bolt-elements-borderColorActive bg-bolt-elements-item-backgroundAccent text-bolt-elements-item-contentAccent'
                : 'border-bolt-elements-borderColor bg-transparent text-bolt-elements-textSecondary hover:border-bolt-elements-borderColorActive hover:text-bolt-elements-textPrimary',
            )}
          >
            {tab}
          </button>
        ))}
      </nav>
      {error && <ErrorMessage message={error} />}
      {detailTab === 'overview' && (
        <section className="grid gap-4 md:grid-cols-[1fr_280px]">
          <div className="space-y-4 rounded-xl border border-bolt-elements-borderColor bg-bolt-elements-background-depth-2 p-5">
            <h3 className="font-semibold text-bolt-elements-textPrimary">About</h3>
            <p className="text-sm leading-6 text-bolt-elements-textSecondary">{manifest.description}</p>
            <div className="flex flex-wrap gap-2">
              <CategoryPill>{manifest.category}</CategoryPill>
              <CategoryPill>{manifest.license}</CategoryPill>
            </div>
            {installed && (
              <p className="text-xs text-bolt-elements-textTertiary">
                {installed.source === 'marketplace'
                  ? `Marketplace · commit ${installed.sourceCommit?.slice(0, 8)}`
                  : 'Imported local package · source not verified'}
              </p>
            )}
          </div>
          <div className="space-y-3 rounded-xl border border-bolt-elements-borderColor bg-bolt-elements-background-depth-2 p-5">
            <h3 className="font-semibold text-bolt-elements-textPrimary">Plugin status</h3>
            <p className="text-sm text-bolt-elements-textSecondary">
              {installed
                ? installed.enabled
                  ? 'Enabled in this browser profile'
                  : 'Installed and disabled'
                : 'Available to install'}
            </p>
            <p className="text-sm text-bolt-elements-textSecondary">
              {manifest.tools.length} tool{manifest.tools.length === 1 ? '' : 's'} · no additional capabilities
            </p>
            {onUpdate && (
              <button type="button" onClick={onUpdate} className={buttonClass}>
                <RefreshCw className="h-4 w-4" /> Update available
              </button>
            )}
            {onInstall && (
              <button type="button" onClick={onInstall} className={primaryButtonClass}>
                <Download className="h-4 w-4" /> Install plugin
              </button>
            )}
            {versions.length > 1 && (
              <button type="button" onClick={onRollback} className={buttonClass}>
                Restore v{versions[1]}
              </button>
            )}
          </div>
        </section>
      )}
      {detailTab === 'settings' && (
        <section className="space-y-4 rounded-xl border border-bolt-elements-borderColor bg-bolt-elements-background-depth-2 p-5">
          <h3 className="font-semibold text-bolt-elements-textPrimary">Configuration</h3>
          {installed ? (
            manifest.settings.length ? (
              manifest.settings.map((setting) => (
                <label key={setting.key} className="block space-y-1 text-sm text-bolt-elements-textPrimary">
                  <span>{setting.label}</span>
                  {setting.type === 'toggle' ? (
                    <input
                      type="checkbox"
                      checked={Boolean(installed.configuration[setting.key] ?? setting.default)}
                      onChange={(event) =>
                        onConfiguration({ ...installed.configuration, [setting.key]: event.target.checked })
                      }
                    />
                  ) : (
                    <input
                      className={inputClass}
                      type={setting.type === 'number' ? 'number' : 'text'}
                      value={String(installed.configuration[setting.key] ?? setting.default ?? '')}
                      onChange={(event) =>
                        onConfiguration({
                          ...installed.configuration,
                          [setting.key]: setting.type === 'number' ? Number(event.target.value) : event.target.value,
                        })
                      }
                    />
                  )}
                  {setting.description && (
                    <p className="text-xs text-bolt-elements-textSecondary">{setting.description}</p>
                  )}
                </label>
              ))
            ) : (
              <p className="text-sm text-bolt-elements-textSecondary">This plugin has no additional settings.</p>
            )
          ) : (
            <p className="text-sm text-bolt-elements-textSecondary">Install this plugin to configure it.</p>
          )}
          {installed &&
            manifest.tools.map((tool) => {
              const toolName = getPluginToolName(manifest.id, tool);
              const toolEnabled = installed.configuration[`toolDisabled:${tool}`] !== true;

              return (
                <label
                  key={tool}
                  className="flex items-center justify-between border-t border-bolt-elements-borderColor py-3 text-sm text-bolt-elements-textSecondary"
                >
                  <span>
                    <span className="block capitalize text-bolt-elements-textPrimary">
                      {tool.replace('-', ' ')} tool
                    </span>
                    <code className="text-xs">{toolName}</code>
                  </span>
                  <input
                    type="checkbox"
                    checked={toolEnabled}
                    disabled={busy}
                    aria-label={`Enable ${tool} tool`}
                    onChange={(event) => onToolEnabled(tool, event.target.checked)}
                    className="h-4 w-4 accent-purple-500"
                  />
                </label>
              );
            })}
        </section>
      )}
      {detailTab === 'permissions' && (
        <section className="rounded-xl border border-bolt-elements-borderColor bg-bolt-elements-background-depth-2 p-5">
          <div className="flex items-center gap-2 text-emerald-400">
            <ShieldCheck className="h-5 w-5" />
            <h3 className="font-semibold">Permissions</h3>
          </div>
          <p className="mt-3 text-sm text-bolt-elements-textSecondary">
            This reviewed adapter requests no network, project-file, credential, or storage access. Its tools only
            process text arguments supplied by the model.
          </p>
          <p className="mt-3 text-xs text-bolt-elements-textTertiary">Declared capabilities: none</p>
        </section>
      )}
      {detailTab === 'logs' && (
        <section className="space-y-3 rounded-xl border border-bolt-elements-borderColor bg-bolt-elements-background-depth-2 p-5">
          <h3 className="font-semibold text-bolt-elements-textPrimary">Activity</h3>
          {!installed ? (
            <p className="text-sm text-bolt-elements-textSecondary">Install the plugin to see activity.</p>
          ) : logs?.length ? (
            logs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap justify-between gap-2 border-t border-bolt-elements-borderColor py-3 text-sm"
              >
                <span className={log.level === 'error' ? 'text-red-400' : 'text-bolt-elements-textSecondary'}>
                  {log.message}
                </span>
                <time className="text-xs text-bolt-elements-textTertiary">{new Date(log.time).toLocaleString()}</time>
              </div>
            ))
          ) : (
            <p className="text-sm text-bolt-elements-textSecondary">No activity recorded yet.</p>
          )}
        </section>
      )}
    </div>
  );
}
