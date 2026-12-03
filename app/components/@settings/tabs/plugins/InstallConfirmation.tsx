import * as RadixDialog from '@radix-ui/react-dialog';
import { Download, LoaderCircle, ShieldCheck } from 'lucide-react';
import { buttonClass, ErrorMessage, primaryButtonClass } from './plugin-ui';
import type { InstalledPlugin } from '~/lib/plugins/database';
import type { MarketplacePlugin } from '~/lib/plugins/marketplace';
import { pluginManifestSchema } from '~/lib/plugins/schema';

export function InstallConfirmation({
  plugin,
  version,
  installed,
  changelog,
  changelogLoading,
  changelogError,
  busy,
  onCancel,
  onInstall,
}: {
  plugin?: MarketplacePlugin;
  version: string;
  installed?: InstalledPlugin;
  changelog?: string;
  changelogLoading: boolean;
  changelogError: string | null;
  busy: boolean;
  onCancel: () => void;
  onInstall: () => void;
}) {
  if (!plugin) {
    return null;
  }

  return (
    <RadixDialog.Root
      open
      onOpenChange={(open) => {
        if (!open) {
          onCancel();
        }
      }}
    >
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-[130] bg-black/70" />
        <RadixDialog.Content
          onEscapeKeyDown={(event) => {
            if (busy) {
              event.preventDefault();
            }
          }}
          className="fixed left-1/2 top-1/2 z-[131] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-2xl border border-bolt-elements-borderColor bg-bolt-elements-background-depth-1 p-6 shadow-2xl focus:outline-none"
        >
          <RadixDialog.Title className="text-lg font-semibold text-bolt-elements-textPrimary">
            {installed ? `Update ${plugin.manifest.name}?` : `Install ${plugin.manifest.name}?`}
          </RadixDialog.Title>
          <RadixDialog.Description className="text-sm text-bolt-elements-textSecondary">
            Version {version} by {plugin.manifest.publisher}. The package will be checked against the catalog before it
            is stored.
          </RadixDialog.Description>
          <div className="flex items-center gap-2 rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-300">
            <ShieldCheck className="h-4 w-4 shrink-0" /> This plugin requests no extra capabilities.{' '}
            {installed?.enabled ? 'Its current enabled state will be preserved.' : 'The installation starts disabled.'}
          </div>
          {installed &&
            plugin.manifest.tools.some((tool) => {
              const currentManifest = pluginManifestSchema.safeParse(installed.manifest);
              return !currentManifest.success || !currentManifest.data.tools.includes(tool);
            }) && (
              <p className="rounded-lg bg-amber-500/10 p-3 text-sm text-amber-300">
                Newly added tools will stay disabled after the update. Review them in Settings before enabling.
              </p>
            )}
          {changelogLoading && (
            <p role="status" className="text-sm text-bolt-elements-textSecondary">
              Loading release notes…
            </p>
          )}
          {changelogError && <ErrorMessage message={changelogError} />}
          {changelog && (
            <section className="max-h-48 overflow-auto rounded-lg border border-bolt-elements-borderColor p-3">
              <h3 className="mb-2 text-sm font-medium text-bolt-elements-textPrimary">Release notes</h3>
              <pre className="whitespace-pre-wrap break-words text-xs text-bolt-elements-textSecondary">
                {changelog}
              </pre>
            </section>
          )}
          <div className="flex justify-end gap-2">
            <button type="button" className={buttonClass} onClick={onCancel} disabled={busy}>
              Cancel
            </button>
            <button
              type="button"
              className={primaryButtonClass}
              onClick={onInstall}
              disabled={busy || changelogLoading || !!changelogError}
            >
              {busy ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}{' '}
              {installed ? 'Update' : 'Install'}
            </button>
          </div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}
