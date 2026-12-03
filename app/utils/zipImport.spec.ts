import fc from 'fast-check';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { createChatFromZip } from './zipImport';
import { getMessageText } from '~/lib/persistence/messageMigration';

async function zipFileFrom(entries: Record<string, string | Uint8Array>): Promise<File> {
  const zip = new JSZip();

  for (const [path, content] of Object.entries(entries)) {
    zip.file(path, content);
  }

  /*
   * zip.generateAsync produces bytes; File is the only browser type zip.loadAsync
   * accepts here, so it is constructed from a Blob. The buffer is copied into a
   * plain ArrayBuffer because the generated view is typed over ArrayBufferLike,
   * which is wider than BlobPart accepts.
   */
  const bytes = await zip.generateAsync({ type: 'uint8array' });

  return new File([new Uint8Array(bytes)], 'demo.zip', { type: 'application/zip' }) as unknown as File;
}

describe('createChatFromZip', () => {
  it('writes matching legacy and current text with one action per readable file (10c111e)', async () => {
    const name = fc.stringMatching(/^[a-z][a-z0-9-]{0,15}$/);
    const contents = fc.stringMatching(/^[a-zA-Z0-9 \t\r\n]{0,64}$/);

    await fc.assert(
      fc.asyncProperty(
        name,
        fc.uniqueArray(fc.tuple(name, contents), { selector: ([filename]) => filename, minLength: 1, maxLength: 6 }),
        fc.uint8Array({ maxLength: 32 }),
        async (root, files, binary) => {
          const entries = Object.fromEntries(files.map(([filename, text]) => [`${root}/${filename}.txt`, text]));

          const result = await createChatFromZip(
            await zipFileFrom({ ...entries, [`${root}/binary.bin`]: Uint8Array.of(0, ...binary) }),
          );

          const [, assistant] = result.messages;
          const text = getMessageText(assistant);

          expect(assistant).toHaveProperty('content', text);
          expect(result.skippedBinary).toBe(1);
          expect(Array.from(text.matchAll(/filePath="([^"]+)"/g), ([, path]) => path)).toEqual(
            files.map(([filename]) => `${filename}.txt`),
          );

          for (const [filename, content] of files) {
            expect(text).toContain(`filePath="${filename}.txt">\n${content}\n</boltAction>`);
          }
        },
      ),
      { numRuns: 30 },
    );
  });

  it('produces messages whose text is readable by the model pipeline', async () => {
    const result = await createChatFromZip(await zipFileFrom({ 'src/index.ts': 'export const a = 1;' }));

    const [userMessage, filesMessage] = result.messages;

    expect(userMessage.role).toBe('user');
    expect(filesMessage.role).toBe('assistant');

    /*
     * Confirm the imported text is readable through the shared accessor. The
     * separate shape test below ensures ZIP messages carry both v4 `content`
     * and v5 `parts`; a v4-only message is still readable via the accessor's
     * content fallback.
     */
    expect(getMessageText(userMessage)).toBe('Import the "demo" project from ZIP');
    expect(getMessageText(filesMessage)).toContain('<boltArtifact id="imported-files"');
    expect(
      filesMessage.parts
        .filter((part) => part.type === 'text')
        .map((part) => part.text)
        .join(''),
    ).toContain('<boltArtifact id="imported-files"');
    expect(getMessageText(filesMessage)).toContain('<boltAction type="file" filePath="index.ts">');
    expect(getMessageText(filesMessage)).toContain('export const a = 1;');
  });

  it('writes both the v4 content field and the parts array', async () => {
    const result = await createChatFromZip(await zipFileFrom({ 'README.md': '# demo' }));
    const [, filesMessage] = result.messages;

    expect(typeof (filesMessage as unknown as { content: unknown }).content).toBe('string');
    expect(Array.isArray(filesMessage.parts)).toBe(true);
    expect(filesMessage.parts.length).toBeGreaterThan(0);
  });

  it('strips a common root prefix', async () => {
    const result = await createChatFromZip(
      await zipFileFrom({ 'my-project/src/index.ts': 'export const a = 1;', 'my-project/README.md': '# demo' }),
    );

    expect(getMessageText(result.messages[1])).toContain('filePath="src/index.ts"');
    expect(getMessageText(result.messages[1])).not.toContain('my-project/src/index.ts');
  });

  it('reports a Node project when package.json is present', async () => {
    const result = await createChatFromZip(
      await zipFileFrom({ 'package.json': JSON.stringify({ name: 'demo', dependencies: { react: '19.0.0' } }) }),
    );

    expect(result.hasPackageJson).toBe(true);
    expect(result.hasExpoConfig).toBe(false);
  });

  it('flags an Expo project and neutralises its scripts', async () => {
    const pkg = JSON.stringify({
      name: 'demo',
      scripts: { start: 'expo start', build: 'expo export' },
      dependencies: { expo: '52.0.0' },
    });

    const result = await createChatFromZip(await zipFileFrom({ 'package.json': pkg }));
    const text = getMessageText(result.messages[1]);

    expect(result.hasExpoConfig).toBe(true);

    /* Both runnable scripts are replaced; only the explanatory note survives. */
    expect(text).not.toContain('"start": "expo start"');
    expect(text).not.toContain('"build": "expo export"');
    expect(text).toContain('_note');
    expect(text).toContain('"expo": "52.0.0"');
  });

  it('rejects an archive with no readable text files', async () => {
    await expect(createChatFromZip(await zipFileFrom({}))).rejects.toThrow(/no files/i);
  });
});
