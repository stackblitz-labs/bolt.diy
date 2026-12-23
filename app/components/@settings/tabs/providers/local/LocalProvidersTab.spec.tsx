import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('~/lib/hooks/useSettings', () => ({
  useSettings: () => ({
    providers: {
      OpenAILike: { name: 'OpenAILike', settings: { enabled: false }, staticModels: [] },
      LMStudio: { name: 'LMStudio', settings: { enabled: false }, staticModels: [] },
      Ollama: { name: 'Ollama', settings: { enabled: false }, staticModels: [] },
    },
    updateProviderSettings: vi.fn(),
  }),
}));

vi.mock('~/lib/hooks/useLocalModelHealth', () => ({
  useLocalModelHealth: () => ({
    startMonitoring: vi.fn(),
    stopMonitoring: vi.fn(),
  }),
}));

vi.mock('~/components/ui/use-toast', () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

vi.mock('./ProviderCard', () => ({
  default: ({ provider }: { provider: { name: string } }) =>
    React.createElement('div', { 'data-provider-card': provider.name }, provider.name),
}));

import LocalProvidersTab from './LocalProvidersTab';

describe('LocalProvidersTab provider ordering (JSTS-FALSY-ZERO-MAP-001)', () => {
  it('orders Ollama first, then LMStudio, then OpenAILike', () => {
    const html = renderToStaticMarkup(React.createElement(LocalProvidersTab));
    const renderedOrder = Array.from(html.matchAll(/data-provider-card="([^"]+)"/g), (m) => m[1]);
    expect(renderedOrder).toEqual(['Ollama', 'LMStudio', 'OpenAILike']);
  });
});
