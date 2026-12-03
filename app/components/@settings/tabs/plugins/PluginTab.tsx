import { Blocks, ExternalLink, LoaderCircle, Plus, RefreshCw, Search, Upload } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DeveloperWizard, type Draft } from './DeveloperWizard';
import { InstallConfirmation } from './InstallConfirmation';
import { PluginDetails, type DetailTab } from './PluginDetails';
import { buttonClass, CATEGORIES, CategoryPill, ErrorMessage, inputClass, primaryButtonClass } from './plugin-ui';
import type { MarketplaceSnapshot, MarketplacePlugin } from '~/lib/plugins/marketplace';
import { pluginManifestSchema, type PluginManifest } from '~/lib/plugins/schema';
import {
  createDraftManifest,
  exportPluginDraft,
  fetchMarketplaceChangelog,
  installFromMarketplace,
  installLocalPackage,
  loadMarketplace,
  getPluginUpdates,
} from '~/lib/plugins/service';
import { usePluginStore } from '~/lib/stores/plugins';
import { classNames } from '~/utils/classNames';

type View = 'marketplace' | 'installed' | 'updates' | 'develop';

const MARKETPLACE_URL = 'https://github.com/dustinwloring1988/bolt-marketplace';

function PluginCard({
  plugin,
  onOpen,
  installed,
  updateAvailable,
}: {
  plugin: MarketplacePlugin;
  onOpen: () => void;
  installed: boolean;
  updateAvailable: boolean;
}) {
  const manifest = plugin.manifest;

  return (
    <article className="flex min-h-[220px] flex-col rounded-xl border border-bolt-elements-borderColor bg-bolt-elements-background-depth-2 p-4 transition-colors hover:border-purple-500/50">
      <button
        type="button"
        onClick={onOpen}
        className="flex flex-1 appearance-none items-start gap-3 border-0 bg-transparent text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-purple-500"
      >
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-purple-500/20 bg-purple-500/10 text-purple-400">
          <Blocks className="h-5 w-5" />
        </span>
        <span className="min-w-0">
          <span className="block truncate font-semibold text-bolt-elements-textPrimary">{manifest.name}</span>
          <span className="mt-0.5 block text-xs text-bolt-elements-textTertiary">
            {manifest.publisher} · v{manifest.version}
          </span>
          <span className="mt-3 line-clamp-3 block text-sm leading-5 text-bolt-elements-textSecondary">
            {manifest.description}
          </span>
        </span>
      </button>
      <div className="mt-4 flex items-center justify-between gap-2">
        <CategoryPill>{manifest.category}</CategoryPill>
        <span className="text-xs text-bolt-elements-textTertiary">
          {updateAvailable ? 'Update available' : installed ? 'Installed' : ''}
        </span>
        <button type="button" onClick={onOpen} className={buttonClass}>
          {installed ? 'Manage' : 'Details'}
        </button>
      </div>
    </article>
  );
}

export default function PluginTab() {
  const plugins = usePluginStore((state) => state.plugins);
  const storeBusy = usePluginStore((state) => state.busy);
  const storeError = usePluginStore((state) => state.error);
  const initialize = usePluginStore((state) => state.initialize);
  const setEnabled = usePluginStore((state) => state.setEnabled);
  const setConfiguration = usePluginStore((state) => state.setConfiguration);
  const uninstall = usePluginStore((state) => state.uninstall);
  const rollback = usePluginStore((state) => state.rollback);
  const loadLogs = usePluginStore((state) => state.loadLogs);
  const logs = usePluginStore((state) => state.logs);
  const importInput = useRef<HTMLInputElement>(null);
  const [view, setView] = useState<View>('marketplace');
  const [snapshot, setSnapshot] = useState<MarketplaceSnapshot | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('All categories');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>('overview');

  const [installTarget, setInstallTarget] = useState<{
    pluginId: string;
    version: MarketplacePlugin['versions'][number];
  } | null>(null);

  const [changelogText, setChangelogText] = useState<string>();
  const [changelogLoading, setChangelogLoading] = useState(false);
  const [changelogError, setChangelogError] = useState<string | null>(null);
  const changelogRequestRef = useRef(0);

  const [operationError, setOperationError] = useState<string | null>(null);
  const [draftStep, setDraftStep] = useState(0);

  const [draft, setDraft] = useState<Draft>({
    id: 'boltdiy.text-utilities',
    name: 'Text Utilities',
    description: 'Count and transform text with deterministic tools.',
    publisher: 'Bolt.diy',
    license: 'MIT',
    category: 'Productivity',
    version: '1.0.0',
  });

  const [draftTools, setDraftTools] = useState<PluginManifest['tools']>(['count', 'transform']);

  const refreshCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    setCatalogError(null);

    try {
      setSnapshot(await loadMarketplace());
    } catch (error) {
      setCatalogError(error instanceof Error ? error.message : 'Could not load the marketplace.');
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  useEffect(() => {
    void initialize();
    void refreshCatalog();
  }, [initialize, refreshCatalog]);

  const updates = useMemo(() => getPluginUpdates(snapshot, plugins), [snapshot, plugins]);
  const catalogPlugins = snapshot?.plugins ?? [];

  const installedAsPlugins = plugins.flatMap((record) => {
    const parsed = pluginManifestSchema.safeParse(record.manifest);

    return parsed.success ? [{ id: record.id, manifest: parsed.data, versions: [] }] : [];
  });
  const displayedPlugins = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();

    const sourcePlugins = view === 'installed' ? installedAsPlugins : catalogPlugins;

    return sourcePlugins.filter((plugin) => {
      const matchesSearch =
        !normalizedSearch ||
        [plugin.manifest.name, plugin.manifest.description, plugin.manifest.publisher].some((value) =>
          value.toLowerCase().includes(normalizedSearch),
        );

      const matchesCategory = category === 'All categories' || plugin.manifest.category === category;
      const matchesUpdates = view !== 'updates' || updates.some((update) => update.pluginId === plugin.id);

      return matchesSearch && matchesCategory && matchesUpdates;
    });
  }, [catalogPlugins, installedAsPlugins, search, category, view, updates]);

  const selectedInstalled = plugins.find((plugin) => plugin.id === selectedId);
  const selectedMarketplace = catalogPlugins.find((plugin) => plugin.id === selectedId);
  const selectedUpdate = updates.find((update) => update.pluginId === selectedId);
  const selectedManifest = (selectedInstalled?.manifest as PluginManifest | undefined) ?? selectedMarketplace?.manifest;

  useEffect(() => {
    if (selectedId && detailTab === 'logs') {
      void loadLogs(selectedId);
    }
  }, [selectedId, detailTab, loadLogs]);

  async function runOperation(operation: () => Promise<void>) {
    setOperationError(null);

    try {
      await operation();
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : 'Plugin operation failed.');
    }
  }

  async function handleImport(file?: File) {
    if (!file) {
      return;
    }

    setOperationError(null);

    try {
      await installLocalPackage(file);
      setView('installed');
      setSelectedId(null);
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : 'Could not import this plugin package.');
    }
  }

  async function handleExportDraft() {
    setOperationError(null);

    try {
      const manifest = createDraftManifest({ ...draft, tools: draftTools });
      await exportPluginDraft(manifest);
    } catch (error) {
      setOperationError(error instanceof Error ? error.message : 'Draft details are invalid.');
    }
  }

  function goBack() {
    setSelectedId(null);
    setDetailTab('overview');
    setOperationError(null);
  }

  async function openInstallConfirmation(pluginId: string, version: MarketplacePlugin['versions'][number]) {
    const requestId = ++changelogRequestRef.current;
    setInstallTarget({ pluginId, version });
    setChangelogText(undefined);
    setChangelogError(null);

    if (!snapshot || !version.changelogPath) {
      setChangelogLoading(false);
      return;
    }

    setChangelogLoading(true);

    try {
      const text = await fetchMarketplaceChangelog(snapshot, version);

      if (requestId === changelogRequestRef.current) {
        setChangelogText(text);
      }
    } catch (error) {
      if (requestId === changelogRequestRef.current) {
        setChangelogError(error instanceof Error ? error.message : 'Could not load this release changelog.');
      }
    } finally {
      if (requestId === changelogRequestRef.current) {
        setChangelogLoading(false);
      }
    }
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 pb-8">
      <input
        ref={importInput}
        type="file"
        accept=".zip,application/zip,application/x-zip-compressed"
        className="sr-only"
        aria-label="Select a plugin ZIP package"
        onChange={(event) => {
          void handleImport(event.target.files?.[0]);
          event.currentTarget.value = '';
        }}
      />

      {selectedManifest && selectedId ? (
        <PluginDetails
          manifest={selectedManifest}
          installed={selectedInstalled}
          detailTab={detailTab}
          setDetailTab={setDetailTab}
          onBack={goBack}
          logs={logs[selectedId] ?? []}
          busy={storeBusy}
          onEnabled={(enabled) => runOperation(() => setEnabled(selectedId, enabled))}
          onUninstall={() => {
            if (window.confirm(`Uninstall ${selectedManifest.name}? Its plugin settings will be removed.`)) {
              void runOperation(async () => {
                await uninstall(selectedId);
                goBack();
              });
            }
          }}
          onRollback={() => runOperation(() => rollback(selectedId))}
          onConfiguration={(configuration) => runOperation(() => setConfiguration(selectedId, configuration))}
          onToolEnabled={(tool, enabled) =>
            runOperation(() =>
              setConfiguration(selectedId, {
                ...selectedInstalled?.configuration,
                [`toolDisabled:${tool}`]: !enabled,
              }),
            )
          }
          onUpdate={
            selectedMarketplace && selectedInstalled && selectedUpdate
              ? () => void openInstallConfirmation(selectedMarketplace.id, selectedUpdate.version)
              : undefined
          }
          onInstall={
            selectedMarketplace && !selectedInstalled
              ? () => {
                  const version = selectedMarketplace.versions.find(
                    (candidate) => candidate.version === selectedMarketplace.manifest.version,
                  );

                  if (version) {
                    void openInstallConfirmation(selectedMarketplace.id, version);
                  }
                }
              : undefined
          }
          error={operationError ?? storeError}
        />
      ) : view === 'develop' ? (
        <DeveloperWizard
          step={draftStep}
          setStep={setDraftStep}
          draft={draft}
          setDraft={setDraft}
          tools={draftTools}
          setTools={setDraftTools}
          busy={storeBusy}
          onCancel={() => {
            setView('marketplace');
            setOperationError(null);
          }}
          onExport={() => void handleExportDraft()}
          error={operationError}
        />
      ) : (
        <>
          <header className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.16em] text-purple-400">Extensions</p>
              <h2 className="mt-1 text-2xl font-semibold text-bolt-elements-textPrimary">Plugin Marketplace</h2>
              <p className="mt-1 max-w-2xl text-sm text-bolt-elements-textSecondary">
                Discover and manage reviewed plugins from the Bolt marketplace.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void refreshCatalog()}
                disabled={loadingCatalog}
                className={buttonClass}
              >
                {loadingCatalog ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}{' '}
                Check for Updates
              </button>
              <button type="button" onClick={() => importInput.current?.click()} className={buttonClass}>
                <Upload className="h-4 w-4" /> Install Plugin
              </button>
              <button
                type="button"
                onClick={() => {
                  setView('develop');
                  setDraftStep(0);
                }}
                className={primaryButtonClass}
              >
                <Plus className="h-4 w-4" /> Develop Plugin
              </button>
            </div>
          </header>

          <nav aria-label="Plugin views" className="flex flex-wrap gap-1 border-b border-bolt-elements-borderColor">
            {(
              [
                ['marketplace', 'Marketplace'],
                ['installed', 'Installed'],
                ['updates', 'Updates'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setView(id)}
                aria-current={view === id ? 'page' : undefined}
                className={classNames(
                  'appearance-none rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors',
                  view === id
                    ? 'border-bolt-elements-borderColorActive bg-bolt-elements-item-backgroundAccent text-bolt-elements-item-contentAccent'
                    : 'border-bolt-elements-borderColor bg-transparent text-bolt-elements-textSecondary hover:border-bolt-elements-borderColorActive hover:text-bolt-elements-textPrimary',
                )}
              >
                {label}
                {id === 'updates' && updates.length > 0 ? (
                  <span className="ml-2 rounded-full bg-purple-500/20 px-1.5 py-0.5 text-xs text-purple-300">
                    {updates.length}
                  </span>
                ) : null}
                {id === 'installed' ? (
                  <span className="ml-2 rounded-full bg-bolt-elements-background-depth-3 px-1.5 py-0.5 text-xs">
                    {plugins.length}
                  </span>
                ) : null}
              </button>
            ))}
          </nav>

          <div className="flex flex-wrap gap-3">
            <label className="relative min-w-[220px] flex-1">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-bolt-elements-textTertiary" />
              <input
                className={`${inputClass} pl-9`}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search plugins..."
                aria-label="Search plugins"
              />
            </label>
            <label className="sr-only" htmlFor="plugin-category">
              Filter by category
            </label>
            <select
              id="plugin-category"
              className={`${inputClass} w-auto min-w-44`}
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              <option>All categories</option>
              {CATEGORIES.map((item) => (
                <option key={item}>{item}</option>
              ))}
            </select>
          </div>

          {(operationError || storeError) && <ErrorMessage message={operationError ?? storeError ?? ''} />}

          {catalogError && !snapshot ? (
            <div className="space-y-3 rounded-xl border border-bolt-elements-borderColor bg-bolt-elements-background-depth-2 p-6 text-center">
              <h3 className="font-medium text-bolt-elements-textPrimary">Marketplace unavailable</h3>
              <p className="text-sm text-bolt-elements-textSecondary">{catalogError}</p>
              <div className="flex flex-wrap justify-center gap-2">
                <button type="button" className={buttonClass} onClick={() => void refreshCatalog()}>
                  Try again
                </button>
                <a className={buttonClass} href={MARKETPLACE_URL} target="_blank" rel="noreferrer">
                  <ExternalLink className="h-4 w-4" /> Open repository
                </a>
              </div>
            </div>
          ) : null}

          {snapshot?.stale && (
            <p role="status" className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-300">
              Showing the last saved catalog from {new Date(snapshot.fetchedAt).toLocaleString()}. Update checks may be
              out of date.
            </p>
          )}

          {loadingCatalog && !snapshot ? (
            <div className="flex items-center justify-center gap-2 py-16 text-sm text-bolt-elements-textSecondary">
              <LoaderCircle className="h-4 w-4 animate-spin" /> Loading marketplace…
            </div>
          ) : null}

          {snapshot && !catalogError && catalogPlugins.length === 0 && view === 'marketplace' ? (
            <div className="rounded-xl border border-dashed border-bolt-elements-borderColor bg-bolt-elements-background-depth-2 px-6 py-12 text-center">
              <Blocks className="mx-auto h-9 w-9 text-bolt-elements-textTertiary" />
              <h3 className="mt-3 font-medium text-bolt-elements-textPrimary">No plugins published yet</h3>
              <p className="mx-auto mt-1 max-w-md text-sm text-bolt-elements-textSecondary">
                The marketplace repository is connected. Import a reviewed ZIP package or create a plugin draft to get
                started.
              </p>
              <button type="button" onClick={() => importInput.current?.click()} className={`${buttonClass} mt-4`}>
                <Upload className="h-4 w-4" /> Install from ZIP
              </button>
            </div>
          ) : null}

          {snapshot && catalogPlugins.length > 0 && displayedPlugins.length === 0 && (
            <p className="rounded-xl border border-bolt-elements-borderColor p-8 text-center text-sm text-bolt-elements-textSecondary">
              {view === 'installed' && plugins.length === 0
                ? 'No plugins installed yet.'
                : view === 'updates' && updates.length === 0
                  ? 'All installed plugins are up to date.'
                  : 'No plugins match these filters.'}
            </p>
          )}

          {displayedPlugins.length > 0 && (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {displayedPlugins.map((plugin) => (
                <PluginCard
                  key={plugin.id}
                  plugin={plugin}
                  onOpen={() => {
                    setSelectedId(plugin.id);
                    setDetailTab('overview');
                  }}
                  installed={plugins.some((installed) => installed.id === plugin.id)}
                  updateAvailable={updates.some((update) => update.pluginId === plugin.id)}
                />
              ))}
            </div>
          )}
        </>
      )}

      {installTarget && snapshot && (
        <InstallConfirmation
          plugin={snapshot.plugins.find((plugin) => plugin.id === installTarget.pluginId)}
          version={installTarget.version.version}
          installed={plugins.find((plugin) => plugin.id === installTarget.pluginId)}
          changelog={changelogText}
          changelogLoading={changelogLoading}
          changelogError={changelogError}
          busy={storeBusy}
          onCancel={() => {
            changelogRequestRef.current += 1;
            setInstallTarget(null);
            setChangelogText(undefined);
            setChangelogError(null);
          }}
          onInstall={() =>
            void runOperation(async () => {
              await installFromMarketplace(snapshot, installTarget.pluginId, installTarget.version);
              changelogRequestRef.current += 1;
              setInstallTarget(null);
              setChangelogText(undefined);
              setChangelogError(null);
              setView('installed');
            })
          }
        />
      )}
    </div>
  );
}
