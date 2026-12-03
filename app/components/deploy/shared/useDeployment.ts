import { useState, useEffect, useCallback, useMemo } from 'react';
import { toast } from 'react-toastify';
import type { BaseRepository, DeploymentService, DeploymentState } from './types';
import { logStore } from '~/lib/stores/logs';

export function useDeployment<TRepo extends BaseRepository = BaseRepository>(
  service: DeploymentService<TRepo>,
  isOpen: boolean,
  projectName: string,
) {
  const [state, setState] = useState<DeploymentState>({
    repoName: '',
    isPrivate: false,
    isLoading: false,
    isFetchingRepos: false,
    repoSearchQuery: '',
    showSuccessDialog: false,
    createdRepoUrl: '',
    pushedFiles: [],
    showAuthDialog: false,
  });

  const [user, setUser] = useState<any>(null);
  const [recentRepos, setRecentRepos] = useState<TRepo[]>([]);

  const filteredRepos = useMemo(() => {
    const query = state.repoSearchQuery.toLowerCase().trim();

    return query
      ? recentRepos.filter(
          (repo) => repo.name.toLowerCase().includes(query) || repo.description?.toLowerCase().includes(query),
        )
      : recentRepos;
  }, [recentRepos, state.repoSearchQuery]);

  const updateState = useCallback((updates: Partial<DeploymentState>) => {
    setState((prev) => ({ ...prev, ...updates }));
  }, []);

  const fetchRepositories = useCallback(
    async (token: string) => {
      if (!token) {
        logStore.logError(`No ${service.getServiceName()} token available`);
        toast.error(`${service.getServiceName()} authentication required`);

        return;
      }

      try {
        updateState({ isFetchingRepos: true });

        const repos = await service.fetchRepositories(token);
        setRecentRepos(repos);
      } catch (error) {
        console.error(`Failed to fetch ${service.getServiceName()} repositories:`, error);
        logStore.logError(`Failed to fetch ${service.getServiceName()} repositories`, { error });
        toast.error('Failed to fetch recent repositories');
      } finally {
        updateState({ isFetchingRepos: false });
      }
    },
    [service, updateState],
  );

  useEffect(() => {
    if (!isOpen) {
      return;
    }

    const connection = service.getConnection();
    updateState({ repoName: service.sanitizeRepoName(projectName) });

    if (connection?.user && connection.token) {
      setUser(connection.user);

      if (connection.token.trim()) {
        void fetchRepositories(connection.token);
      }
    }
  }, [isOpen, projectName, service, fetchRepositories, updateState]);

  const handleDeploy = useCallback(
    async (files: Record<string, string>) => {
      const connection = service.getConnection();

      if (!connection?.token || !connection?.user) {
        toast.error(`Please connect your ${service.getServiceName()} account in Settings > Connections first`);
        return { success: false, error: 'Not connected' };
      }

      if (!state.repoName.trim()) {
        toast.error('Repository name is required');
        return { success: false, error: 'Repository name required' };
      }

      updateState({ isLoading: true });

      try {
        const sanitizedName = service.sanitizeRepoName(state.repoName);

        // Warn if name was changed
        if (sanitizedName !== state.repoName && sanitizedName !== state.repoName.toLowerCase()) {
          toast.info(
            `Repository name sanitized to "${sanitizedName}" to meet ${service.getServiceName()} requirements`,
          );
        }

        // Check if repository exists
        const existingRepo = await service.repositoryExists(sanitizedName, connection.token);

        let repo: TRepo;

        if (existingRepo) {
          const confirmOverwrite = window.confirm(
            `Repository "${sanitizedName}" already exists. Do you want to update it? This will add or modify files in the repository.`,
          );

          if (!confirmOverwrite) {
            return { success: false, error: 'User cancelled' };
          }

          repo = existingRepo;
        } else {
          // Create new repository
          repo = await service.createRepository(sanitizedName, state.isPrivate, connection.token);
          toast.success(`Repository "${sanitizedName}" created successfully!`);
        }

        // Push files
        const pushedFiles = await service.pushFiles(repo.url, files, connection.token, (current, total) => {
          // Progress callback - could be used for UI updates
          console.log(`Pushing files: ${current}/${total}`);
        });

        updateState({
          showSuccessDialog: true,
          createdRepoUrl: repo.url,
          pushedFiles,
        });

        return { success: true, repoUrl: repo.url, pushedFiles };
      } catch (error) {
        console.error('Deployment failed:', error);
        logStore.logError('Deployment failed', { error });

        const errorMessage = error instanceof Error ? error.message : 'Deployment failed';
        toast.error(errorMessage);

        return { success: false, error: errorMessage };
      } finally {
        updateState({ isLoading: false });
      }
    },
    [service, state.repoName, state.isPrivate, updateState],
  );

  return {
    state,
    user,
    recentRepos: filteredRepos,
    allRepos: recentRepos,
    updateState,
    fetchRepositories,
    handleDeploy,
    isConnected: service.isConnected(),
  };
}
