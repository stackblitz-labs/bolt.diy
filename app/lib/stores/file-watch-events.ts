// The client build aliases the bare buffer specifier to a browser shim.
// eslint-disable-next-line unicorn/prefer-node-protocol
import { Buffer } from 'buffer';
import type { PathWatcherEvent } from '@webcontainer/api';
import { getEncoding } from 'istextorbinary';
import type { FileMap } from './files';

const utf8TextDecoder = new TextDecoder('utf8', { fatal: true });

export function applyFileWatchEvents(currentFiles: FileMap, events: PathWatcherEvent[]): FileMap | undefined {
  let nextFiles: FileMap | undefined;

  const update = (path: string, value?: FileMap[string]) => {
    nextFiles ??= { ...currentFiles };

    if (value === undefined) {
      delete nextFiles[path];
    } else {
      nextFiles[path] = value;
    }
  };

  for (const { type, path, buffer } of events) {
    // remove any trailing slashes
    const sanitizedPath = path.replace(/\/+$/g, '');
    const files = nextFiles ?? currentFiles;
    const previous = files[sanitizedPath];

    switch (type) {
      case 'add_dir': {
        if (previous?.type !== 'folder') {
          update(sanitizedPath, { type: 'folder' });
        }

        break;
      }
      case 'remove_dir': {
        const prefix = sanitizedPath + '/';

        for (const direntPath of Object.keys(files)) {
          if (direntPath === sanitizedPath || direntPath.startsWith(prefix)) {
            update(direntPath);
          }
        }

        break;
      }
      case 'add_file':
      case 'change': {
        /**
         * @note This check is purely for the editor. The way we detect this is not
         * bullet-proof and it's a best guess so there might be false-positives.
         * The reason we do this is because we don't want to display binary files
         * in the editor nor allow to edit them.
         */
        const isBinary = isBinaryFile(buffer);
        const content = isBinary ? '' : decodeFileContent(buffer);

        if (previous?.type !== 'file' || previous.content !== content || previous.isBinary !== isBinary) {
          update(sanitizedPath, {
            ...previous,
            type: 'file',
            content,
            isBinary,
          });
        }

        break;
      }
      case 'remove_file': {
        if (sanitizedPath in files) {
          update(sanitizedPath);
        }

        break;
      }
      case 'update_directory': {
        // we don't care about these events
        break;
      }
    }
  }

  return nextFiles;
}

function decodeFileContent(buffer?: Uint8Array) {
  if (!buffer || buffer.byteLength === 0) {
    return '';
  }

  try {
    return utf8TextDecoder.decode(buffer);
  } catch (error) {
    console.log(error);
    return '';
  }
}

function isBinaryFile(buffer: Uint8Array | undefined) {
  if (buffer === undefined) {
    return false;
  }

  return getEncoding(convertToBuffer(buffer), { chunkLength: 100 }) === 'binary';
}

/**
 * Converts a `Uint8Array` into a Node.js `Buffer` by copying the prototype.
 * The goal is to  avoid expensive copies. It does create a new typed array
 * but that's generally cheap as long as it uses the same underlying
 * array buffer.
 */
function convertToBuffer(view: Uint8Array): Buffer {
  return Buffer.from(view.buffer, view.byteOffset, view.byteLength);
}
