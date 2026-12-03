import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { DeploymentService } from './types';
import { useDeployment } from './useDeployment';

it('filters repositories and clears loading when an overwrite is declined', async () => {
  const repo = { name: 'alpha', description: 'Demo site', url: 'https://example.test/alpha' };
  const other = { name: 'beta', url: 'https://example.test/beta' };

  const service: DeploymentService = {
    getConnection: () => ({ token: 'test-token', user: { id: 'user' } }),
    isConnected: () => true,
    fetchRepositories: vi.fn().mockResolvedValue([repo, other]),
    repositoryExists: vi.fn().mockResolvedValue(repo),
    createRepository: vi.fn(),
    pushFiles: vi.fn(),
    sanitizeRepoName: (name) => name.toLowerCase(),
    getAuthDialogComponent: () => () => null,
    getServiceName: () => 'Test',
    getStorageKey: () => 'test',
  };

  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);

  try {
    const { result } = renderHook(() => useDeployment(service, true, 'Alpha'));
    await waitFor(() => expect(result.current.recentRepos).toEqual([repo, other]));

    act(() => result.current.updateState({ repoSearchQuery: ' DEMO ' }));
    expect(result.current.recentRepos).toEqual([repo]);
    expect(result.current.allRepos).toEqual([repo, other]);

    await act(async () => {
      expect(await result.current.handleDeploy({ 'index.html': 'hello' })).toEqual({
        success: false,
        error: 'User cancelled',
      });
    });
    expect(confirm).toHaveBeenCalledOnce();
    expect(service.createRepository).not.toHaveBeenCalled();
    expect(service.pushFiles).not.toHaveBeenCalled();
    expect(result.current.state.isLoading).toBe(false);
  } finally {
    confirm.mockRestore();
  }
});
