export const DEFAULT_TAB_CONFIG = [
  // User Window Tabs (Always visible by default)
  { id: 'settings', visible: true, window: 'user' as const, order: 0 },
  { id: 'features', visible: true, window: 'user' as const, order: 1 },
  { id: 'data', visible: true, window: 'user' as const, order: 2 },
  { id: 'cloud-providers', visible: true, window: 'user' as const, order: 3 },
  { id: 'local-providers', visible: true, window: 'user' as const, order: 4 },
  { id: 'connectors', visible: true, window: 'user' as const, order: 5 },
  { id: 'notifications', visible: true, window: 'user' as const, order: 6 },
  { id: 'event-logs', visible: true, window: 'user' as const, order: 7 },
  { id: 'mcp', visible: true, window: 'user' as const, order: 8 },
  { id: 'plugins', visible: true, window: 'user' as const, order: 9 },

  // Legacy individual connector tabs (hidden by default, kept for backward compatibility)
  { id: 'github', visible: false, window: 'user' as const, order: 10 },
  { id: 'gitlab', visible: false, window: 'user' as const, order: 11 },
  { id: 'netlify', visible: false, window: 'user' as const, order: 12 },
  { id: 'vercel', visible: false, window: 'user' as const, order: 13 },
  { id: 'supabase', visible: false, window: 'user' as const, order: 14 },

  // User Window Tabs (In dropdown, initially hidden)
];
