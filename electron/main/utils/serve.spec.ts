import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: { getAppPath: () => '/tmp' },
}));

vi.mock('./constants', () => ({
  isDev: false,
}));

import { serveAsset } from './serve';

describe('electron serveAsset path containment & URI decoding (CWE-22)', () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('blocks sibling-prefix path traversal via encoded slash (/..%2f) and handles malformed URI encoding', async () => {
    const parentDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bolt-serve-test-'));
    tempDirs.push(parentDir);

    const assetsDir = path.join(parentDir, 'client');
    const siblingSecretDir = path.join(parentDir, 'client-secret');
    await fs.mkdir(assetsDir, { recursive: true });
    await fs.mkdir(siblingSecretDir, { recursive: true });

    await fs.writeFile(path.join(assetsDir, 'index.txt'), 'public-asset');
    await fs.writeFile(path.join(siblingSecretDir, 'secret.txt'), 'top-secret-data');

    // 1. Valid asset inside assetsDir must be served
    const okRes = await serveAsset(new Request('http://localhost:5173/index.txt'), assetsDir);
    expect(okRes).toBeDefined();
    expect(await okRes!.text()).toBe('public-asset');

    // 2. Sibling-prefix traversal (/..%2fclient-secret/secret.txt) must be blocked
    const traversalRes = await serveAsset(
      new Request('http://localhost:5173/..%2fclient-secret/secret.txt'),
      assetsDir,
    );
    expect(traversalRes).toBeUndefined();

    // 3. Malformed percent-encoding must not throw an uncaught URIError
    const malformedRes = await serveAsset(new Request('http://localhost:5173/%E0%A4%A'), assetsDir);
    expect(malformedRes).toBeUndefined();
  });
});
