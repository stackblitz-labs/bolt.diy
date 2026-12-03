import { renderHook, waitFor } from '@testing-library/react';
import fc from 'fast-check';
import { expect, it, vi } from 'vitest';
import { useGit } from './useGit';

const { clone } = vi.hoisted(() => ({ clone: vi.fn(async (_options: { url: string; ref?: string }) => undefined) }));

vi.mock('isomorphic-git', () => ({ default: { clone } }));
vi.mock('isomorphic-git/http/web', () => ({ default: {} }));
vi.mock('~/lib/webcontainer', () => ({
  webcontainer: Promise.resolve({ workdir: '/home/project', fs: {} }),
}));

it('passes the requested branch separately from the repository URL (8a68560)', async () => {
  const { result } = renderHook(useGit);
  await waitFor(() => expect(result.current.ready).toBe(true));

  const segment = fc.stringMatching(/^[a-z][a-z0-9-]{0,20}$/);

  const branch = fc.option(
    fc.array(segment, { minLength: 1, maxLength: 4 }).map((parts) => parts.join('/')),
    {
      nil: undefined,
    },
  );

  await fc.assert(
    fc.asyncProperty(segment, segment, branch, async (owner, repo, ref) => {
      clone.mockClear();

      const baseUrl = `https://forge.example/${owner}/${repo}.git`;
      await result.current.gitClone(ref === undefined ? baseUrl : `${baseUrl}#${ref}`);

      expect(clone).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ url: baseUrl, ref }));
    }),
    {
      examples: [
        ['owner', 'repo', 'feature/branch'],
        ['owner', 'repo', undefined],
      ],
    },
  );
});
