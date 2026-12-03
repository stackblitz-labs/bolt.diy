import fc from 'fast-check';
import { expect, it, vi } from 'vitest';

it('restores saved project credentials across reloads and clears them on deselection (a109fc1)', async () => {
  const project = fc.stringMatching(/^[a-z][a-z0-9]{0,18}$/);

  await fc.assert(
    fc.asyncProperty(project, fc.string(), fc.boolean(), async (project, anonKey, legacy) => {
      const credentials = { anonKey, supabaseUrl: `https://${project}.example` };
      const data = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => data.set(key, value),
        removeItem: (key: string) => data.delete(key),
      });
      vi.resetModules();

      try {
        if (legacy) {
          data.set('supabase_connection', JSON.stringify({ user: null, token: '', selectedProjectId: project }));
          data.set('supabaseCredentials', JSON.stringify(credentials));
        } else {
          const { updateSupabaseConnection } = await import('./supabase');
          updateSupabaseConnection({ selectedProjectId: project, credentials });
          vi.resetModules();
        }

        const { supabaseConnection, updateSupabaseConnection } = await import('./supabase');
        expect(supabaseConnection.get()).toMatchObject({ selectedProjectId: project, credentials });
        updateSupabaseConnection({ selectedProjectId: '' });

        vi.resetModules();

        const reopened = await import('./supabase');
        expect(reopened.supabaseConnection.get()).toMatchObject({ selectedProjectId: '' });
        expect(reopened.supabaseConnection.get().credentials).toBeUndefined();
      } finally {
        vi.unstubAllGlobals();
      }
    }),
    { numRuns: 25 },
  );
});
