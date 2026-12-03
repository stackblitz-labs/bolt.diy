import { ChevronLeft, Download, ShieldCheck, Wrench } from 'lucide-react';
import { buttonClass, CATEGORIES, ErrorMessage, inputClass, primaryButtonClass } from './plugin-ui';
import type { PluginManifest } from '~/lib/plugins/schema';
import { classNames } from '~/utils/classNames';

export type Draft = {
  id: string;
  name: string;
  description: string;
  publisher: string;
  license: string;
  category: PluginManifest['category'];
  version: string;
};

export function DeveloperWizard({
  step,
  setStep,
  draft,
  setDraft,
  tools,
  setTools,
  busy,
  onCancel,
  onExport,
  error,
}: {
  step: number;
  setStep: (step: number) => void;
  draft: Draft;
  setDraft: (draft: Draft) => void;
  tools: PluginManifest['tools'];
  setTools: (tools: PluginManifest['tools']) => void;
  busy: boolean;
  onCancel: () => void;
  onExport: () => void;
  error: string | null;
}) {
  const update = (key: keyof Draft, value: string) => setDraft({ ...draft, [key]: value });
  const steps = ['Basic Information', 'Capabilities', 'Configuration', 'Review'];

  return (
    <div className="space-y-5">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-purple-400">Extensions</p>
          <h2 className="mt-1 text-2xl font-semibold text-bolt-elements-textPrimary">Develop Plugin</h2>
          <p className="mt-1 text-sm text-bolt-elements-textSecondary">
            Create a validated draft for a supported Bolt adapter.
          </p>
        </div>
        <button type="button" onClick={onCancel} className={buttonClass}>
          Cancel
        </button>
      </header>
      <ol aria-label="Plugin draft steps" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {steps.map((label, index) => (
          <li
            key={label}
            aria-current={step === index ? 'step' : undefined}
            className={classNames(
              'rounded-lg border px-3 py-2 text-xs',
              step === index
                ? 'border-purple-500/50 bg-purple-500/10 text-purple-300'
                : 'border-bolt-elements-borderColor text-bolt-elements-textSecondary',
            )}
          >
            <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-bolt-elements-background-depth-3">
              {index + 1}
            </span>
            {label}
          </li>
        ))}
      </ol>
      {error && <ErrorMessage message={error} />}
      <section className="space-y-4 rounded-xl border border-bolt-elements-borderColor bg-bolt-elements-background-depth-2 p-5">
        {step === 0 && (
          <>
            <h3 className="font-semibold text-bolt-elements-textPrimary">Basic Information</h3>
            <div className="grid gap-4 md:grid-cols-2">
              <label className="space-y-1 text-sm text-bolt-elements-textSecondary">
                Plugin ID
                <input className={inputClass} value={draft.id} onChange={(event) => update('id', event.target.value)} />
                <span className="block text-xs">Use publisher.slug, lowercase letters and hyphens.</span>
              </label>
              <label className="space-y-1 text-sm text-bolt-elements-textSecondary">
                Plugin Name
                <input
                  className={inputClass}
                  maxLength={80}
                  value={draft.name}
                  onChange={(event) => update('name', event.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm text-bolt-elements-textSecondary">
                Publisher
                <input
                  className={inputClass}
                  maxLength={80}
                  value={draft.publisher}
                  onChange={(event) => update('publisher', event.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm text-bolt-elements-textSecondary">
                License
                <input
                  className={inputClass}
                  maxLength={40}
                  value={draft.license}
                  onChange={(event) => update('license', event.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm text-bolt-elements-textSecondary">
                Version
                <input
                  className={inputClass}
                  value={draft.version}
                  onChange={(event) => update('version', event.target.value)}
                />
              </label>
              <label className="space-y-1 text-sm text-bolt-elements-textSecondary">
                Category
                <select
                  className={inputClass}
                  value={draft.category}
                  onChange={(event) => setDraft({ ...draft, category: event.target.value as Draft['category'] })}
                >
                  {CATEGORIES.map((item) => (
                    <option key={item}>{item}</option>
                  ))}
                </select>
              </label>
              <label className="space-y-1 text-sm text-bolt-elements-textSecondary md:col-span-2">
                Description
                <textarea
                  className={`${inputClass} min-h-24`}
                  maxLength={400}
                  value={draft.description}
                  onChange={(event) => update('description', event.target.value)}
                />
              </label>
            </div>
          </>
        )}
        {step === 1 && (
          <>
            <h3 className="font-semibold text-bolt-elements-textPrimary">Capabilities</h3>
            <div className="flex items-start gap-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-4">
              <ShieldCheck className="mt-0.5 h-5 w-5 text-emerald-400" />
              <div>
                <p className="text-sm font-medium text-bolt-elements-textPrimary">No additional access requested</p>
                <p className="mt-1 text-sm text-bolt-elements-textSecondary">
                  Version 1 supports the reviewed Text Utilities host adapter. It cannot access the network, project
                  files, credentials, or plugin storage.
                </p>
              </div>
            </div>
          </>
        )}
        {step === 2 && (
          <>
            <h3 className="font-semibold text-bolt-elements-textPrimary">Configuration</h3>
            <p className="text-sm text-bolt-elements-textSecondary">
              Choose which deterministic tools this package contributes. These tools only process text you provide.
            </p>
            {(['count', 'transform'] as const).map((tool) => (
              <label
                key={tool}
                className="flex items-center gap-3 rounded-lg border border-bolt-elements-borderColor p-3 text-sm text-bolt-elements-textPrimary"
              >
                <input
                  type="checkbox"
                  checked={tools.includes(tool)}
                  onChange={(event) =>
                    setTools(
                      event.target.checked
                        ? ([...tools, tool].sort() as PluginManifest['tools'])
                        : tools.filter((item) => item !== tool),
                    )
                  }
                />{' '}
                <Wrench className="h-4 w-4 text-purple-400" />
                <span className="capitalize">
                  {tool === 'count' ? 'Count words, characters, and lines' : 'Transform text'}
                </span>
              </label>
            ))}
            {tools.length === 0 && (
              <p role="alert" className="text-sm text-amber-300">
                Choose at least one tool.
              </p>
            )}
          </>
        )}
        {step === 3 && (
          <>
            <h3 className="font-semibold text-bolt-elements-textPrimary">Review</h3>
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              {Object.entries({
                Name: draft.name,
                ID: draft.id,
                Publisher: draft.publisher,
                Version: draft.version,
                License: draft.license,
                Category: draft.category,
              }).map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs uppercase text-bolt-elements-textTertiary">{label}</dt>
                  <dd className="mt-1 text-bolt-elements-textPrimary">{value}</dd>
                </div>
              ))}
            </dl>
            <p className="border-t border-bolt-elements-borderColor pt-4 text-sm text-bolt-elements-textSecondary">
              {draft.description}
            </p>
            <p className="text-sm text-bolt-elements-textSecondary">
              Tools: {tools.join(', ') || 'none'} · Extra capabilities: none
            </p>
            <p className="text-xs text-bolt-elements-textTertiary">
              The ZIP contains a declarative manifest only. Publishing requires a reviewed change to the marketplace
              repository.
            </p>
          </>
        )}
        <div className="flex justify-between border-t border-bolt-elements-borderColor pt-4">
          <button
            type="button"
            onClick={() => setStep(Math.max(0, step - 1))}
            disabled={step === 0}
            className={buttonClass}
          >
            Back
          </button>
          {step < 3 ? (
            <button
              type="button"
              onClick={() => setStep(step + 1)}
              disabled={step === 2 && tools.length === 0}
              className={primaryButtonClass}
            >
              Next <ChevronLeft className="h-4 w-4 rotate-180" />
            </button>
          ) : (
            <button type="button" onClick={onExport} disabled={busy} className={primaryButtonClass}>
              <Download className="h-4 w-4" /> Export ZIP
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
