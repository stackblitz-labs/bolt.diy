import JSZip from 'jszip';
import { STARTER_TEMPLATES } from '~/utils/constants';

const starterRepositories = new Set(STARTER_TEMPLATES.map(({ githubRepo }) => githubRepo));

function canIncludeTemplateFile(path: string, size: number) {
  return size < 100_000 || /(?:package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(path);
}

function decodeTextFile(bytes: Uint8Array): string | null {
  /*
   * Starter templates are injected through text-based boltAction tags, so binary
   * assets cannot be represented safely in this response format.
   */
  if (bytes.includes(0)) {
    return null;
  }

  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

async function fetchGitHub(url: string, githubToken: string | undefined, headers: HeadersInit = {}) {
  const requestHeaders = new Headers(headers);
  requestHeaders.set('User-Agent', 'bolt.diy-app');

  if (githubToken) {
    requestHeaders.set('Authorization', `Bearer ${githubToken}`);
  }

  const response = await fetch(url, { headers: requestHeaders });

  // A stale or invalid optional token should not prevent access to public templates.
  if (response.status === 401 && githubToken) {
    requestHeaders.delete('Authorization');

    return fetch(url, { headers: requestHeaders });
  }

  return response;
}

// Function to detect if we're running in Cloudflare
function isCloudflareEnvironment(context: any): boolean {
  /*
   * The reliable signal is an ExecutionContext at `context.cloudflare.ctx`, which
   * both the Workers and Pages runtimes provide.
   *
   * This used to require `process.env.NODE_ENV === 'production'` plus one of the
   * `CF_PAGES*` variables. Cloudflare injects those on Pages only — they do not
   * exist on Workers — so after the Pages -> Workers move this returned false
   * everywhere and every template request fell through to the release-zipball
   * path. That path needs the repo to have a published GitHub Release and fails
   * with a 403 otherwise, which broke starter templates.
   */
  const cloudflare = context?.cloudflare;

  if (cloudflare?.ctx && typeof cloudflare.ctx.waitUntil === 'function') {
    return true;
  }

  // Legacy Cloudflare Pages detection, kept for older deployments.
  return !!(cloudflare?.env?.CF_PAGES || cloudflare?.env?.CF_PAGES_URL || cloudflare?.env?.CF_PAGES_COMMIT_SHA);
}

// Cloudflare-compatible method using GitHub Contents API
async function fetchRepoContentsCloudflare(repo: string, githubToken?: string) {
  const baseUrl = 'https://api.github.com';

  // Get repository info to find default branch
  const repoResponse = await fetchGitHub(`${baseUrl}/repos/${repo}`, githubToken, {
    Accept: 'application/vnd.github.v3+json',
  });

  if (!repoResponse.ok) {
    /*
     * Include the status: an unauthenticated caller gets 403 from GitHub's 60
     * requests/hour limit, and reporting that as "Repository not found" sends the
     * user looking for a template bug that does not exist.
     */
    throw new Error(
      repoResponse.status === 403 || repoResponse.status === 429
        ? `GitHub API rate limit exceeded while fetching ${repo}. Set GITHUB_TOKEN to raise the limit.`
        : `Repository not found (HTTP ${repoResponse.status}): ${repo}`,
    );
  }

  const repoData = (await repoResponse.json()) as any;
  const defaultBranch = repoData.default_branch;

  // Get the tree recursively
  const treeResponse = await fetchGitHub(
    `${baseUrl}/repos/${repo}/git/trees/${defaultBranch}?recursive=1`,
    githubToken,
    { Accept: 'application/vnd.github.v3+json' },
  );

  if (!treeResponse.ok) {
    throw new Error(`Failed to fetch repository tree: ${treeResponse.status}`);
  }

  const treeData = (await treeResponse.json()) as any;

  // Filter for files only (not directories) and limit size
  const files = treeData.tree.filter((item: any) => {
    if (item.type !== 'blob') {
      return false;
    }

    if (item.path.startsWith('.git/')) {
      return false;
    }

    return canIncludeTemplateFile(item.path, item.size);
  });

  // Fetch file contents in batches to avoid overwhelming the API
  const batchSize = 10;
  const fileContents = [];

  for (let i = 0; i < files.length; i += batchSize) {
    const batch = files.slice(i, i + batchSize);

    const batchPromises = batch.map(async (file: any) => {
      try {
        const contentResponse = await fetchGitHub(`${baseUrl}/repos/${repo}/contents/${file.path}`, githubToken, {
          Accept: 'application/vnd.github.v3+json',
        });

        if (!contentResponse.ok) {
          console.warn(`Failed to fetch ${file.path}: ${contentResponse.status}`);
          return null;
        }

        const contentData = (await contentResponse.json()) as any;
        const binaryContent = atob(contentData.content.replace(/\s/g, ''));
        const contentBytes = Uint8Array.from(binaryContent, (character) => character.charCodeAt(0));
        const content = decodeTextFile(contentBytes);

        if (content === null) {
          return null;
        }

        return {
          name: file.path.split('/').pop() || '',
          path: file.path,
          content,
        };
      } catch (error) {
        console.warn(`Error fetching ${file.path}:`, error);
        return null;
      }
    });

    const batchResults = await Promise.all(batchPromises);
    fileContents.push(...batchResults.filter(Boolean));

    // Add a small delay between batches to be respectful to the API
    if (i + batchSize < files.length) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  return fileContents;
}

// Your existing method for non-Cloudflare environments
async function fetchRepoContentsZip(repo: string, githubToken?: string) {
  const baseUrl = 'https://api.github.com';

  // Get the latest release
  const releaseResponse = await fetchGitHub(`${baseUrl}/repos/${repo}/releases/latest`, githubToken, {
    Accept: 'application/vnd.github.v3+json',
  });

  if (!releaseResponse.ok) {
    if (releaseResponse.status === 403 || releaseResponse.status === 404) {
      return fetchRepoContentsBranchArchive(repo);
    }

    throw new Error(`GitHub API error: ${releaseResponse.status} - ${releaseResponse.statusText}`);
  }

  const releaseData = (await releaseResponse.json()) as any;
  const zipballUrl = releaseData.zipball_url;

  // Fetch the zipball
  const zipResponse = await fetchGitHub(zipballUrl, githubToken);

  if (!zipResponse.ok) {
    throw new Error(`Failed to fetch release zipball: ${zipResponse.status}`);
  }

  // Get the zip content as ArrayBuffer
  const zipArrayBuffer = await zipResponse.arrayBuffer();

  // Use JSZip to extract the contents
  const zip = await JSZip.loadAsync(zipArrayBuffer);

  // Find the root folder name
  let rootFolderName = '';
  zip.forEach((relativePath) => {
    if (!rootFolderName && relativePath.includes('/')) {
      rootFolderName = relativePath.split('/')[0];
    }
  });

  // Extract all files
  const promises = Object.keys(zip.files).map(async (filename) => {
    const zipEntry = zip.files[filename];

    // Skip directories
    if (zipEntry.dir) {
      return null;
    }

    // Skip the root folder itself
    if (filename === rootFolderName) {
      return null;
    }

    // Remove the root folder from the path
    let normalizedPath = filename;

    if (rootFolderName && filename.startsWith(rootFolderName + '/')) {
      normalizedPath = filename.substring(rootFolderName.length + 1);
    }

    // Get the file content
    const content = decodeTextFile(await zipEntry.async('uint8array'));

    if (content === null) {
      return null;
    }

    return {
      name: normalizedPath.split('/').pop() || '',
      path: normalizedPath,
      content,
    };
  });

  const results = await Promise.all(promises);

  return results.filter(Boolean);
}

async function fetchRepoContentsBranchArchive(repo: string) {
  for (const branch of ['main', 'master']) {
    const response = await fetch(`https://codeload.github.com/${repo}/zip/refs/heads/${branch}`);

    if (response.status === 404) {
      continue;
    }

    if (!response.ok) {
      throw new Error(`Failed to fetch ${branch} branch archive: ${response.status}`);
    }

    return readBranchArchive(response);
  }

  throw new Error(`No main or master branch archive found for ${repo}`);
}

async function readBranchArchive(response: Response, limitFileSizes = false) {
  const zip = await JSZip.loadAsync(await response.arrayBuffer());

  const rootFolder = Object.keys(zip.files)
    .find((path) => path.includes('/'))
    ?.split('/')[0];

  if (!rootFolder) {
    throw new Error('The branch archive is empty');
  }

  const files = await Promise.all(
    Object.entries(zip.files).map(async ([filename, entry]) => {
      if (entry.dir || !filename.startsWith(`${rootFolder}/`)) {
        return null;
      }

      const path = filename.slice(rootFolder.length + 1);
      const bytes = await entry.async('uint8array');

      if (limitFileSizes && !canIncludeTemplateFile(path, bytes.length)) {
        return null;
      }

      const content = decodeTextFile(bytes);

      return content === null ? null : { name: path.split('/').pop() || '', path, content };
    }),
  );

  return files.filter((file) => file !== null);
}

async function fetchCloudflareTemplate(repo: string, githubToken: string | undefined) {
  if (starterRepositories.has(repo)) {
    try {
      // HEAD resolves to the default branch in one public GitHub request.
      const response = await fetch(`https://codeload.github.com/${repo}/zip/HEAD`);

      if (response.ok) {
        const files = await readBranchArchive(response, true);

        if (files.length > 0) {
          return files;
        }
      }
    } catch (error) {
      console.warn('Failed to load the starter archive, falling back to the GitHub API:', error);
    }
  }

  try {
    return await fetchRepoContentsCloudflare(repo, githubToken);
  } catch (error) {
    if (!(error instanceof Error) || !error.message.includes('GitHub API rate limit exceeded')) {
      throw error;
    }

    return fetchRepoContentsBranchArchive(repo);
  }
}

export async function loader({ request, context }: { request: Request; context: any }) {
  const url = new URL(request.url);
  const repo = url.searchParams.get('repo');

  if (!repo) {
    return Response.json({ error: 'Repository name is required' }, { status: 400 });
  }

  try {
    // Access environment variables from Cloudflare context or process.env
    const githubToken =
      context?.cloudflare?.env?.GITHUB_TOKEN || process.env.GITHUB_TOKEN || process.env.VITE_GITHUB_ACCESS_TOKEN;

    const fileList = isCloudflareEnvironment(context)
      ? await fetchCloudflareTemplate(repo, githubToken)
      : await fetchRepoContentsZip(repo, githubToken);

    // Filter out Git metadata for both methods
    const filteredFiles = fileList.filter((file: any) => file.path !== '.git' && !file.path.startsWith('.git/'));

    return Response.json(filteredFiles);
  } catch (error) {
    console.error('Error processing GitHub template:', error);
    console.error('Repository:', repo);
    console.error('Error details:', error instanceof Error ? error.message : String(error));

    return Response.json(
      {
        error: 'Failed to fetch template files',
        details: error instanceof Error ? error.message : String(error),
      },
      { status: 500 },
    );
  }
}
