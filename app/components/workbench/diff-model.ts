export interface DiffBlock {
  lineNumber: number;
  content: string;
  type: 'added' | 'removed' | 'unchanged';
  correspondingLine?: number;
  charChanges?: Array<{
    value: string;
    type: 'added' | 'removed' | 'unchanged';
  }>;
}

const MAX_FILE_SIZE = 1024 * 1024; // 1MB
const BINARY_REGEX = /[\x00-\x08\x0E-\x1F]/;

const isBinaryFile = (content: string) => {
  return content.length > MAX_FILE_SIZE || BINARY_REGEX.test(content);
};

export function processChanges(beforeCode: string, afterCode: string) {
  try {
    if (isBinaryFile(beforeCode) || isBinaryFile(afterCode)) {
      return {
        beforeLines: [],
        afterLines: [],
        hasChanges: false,
        lineChanges: { before: new Set(), after: new Set() },
        unifiedBlocks: [],
        isBinary: true,
      };
    }

    // Normalize line endings and content
    const normalizeContent = (content: string): string[] => {
      return content
        .replace(/\r\n/g, '\n')
        .split('\n')
        .map((line) => line.trimEnd());
    };

    const beforeLines = normalizeContent(beforeCode);
    const afterLines = normalizeContent(afterCode);

    // Early return if files are identical
    if (beforeLines.join('\n') === afterLines.join('\n')) {
      return {
        beforeLines,
        afterLines,
        hasChanges: false,
        lineChanges: { before: new Set(), after: new Set() },
        unifiedBlocks: [],
        isBinary: false,
      };
    }

    const lineChanges = {
      before: new Set<number>(),
      after: new Set<number>(),
    };

    const unifiedBlocks: DiffBlock[] = [];

    const addLine = (
      side: 'before' | 'after',
      index: number,
      correspondingLine: number,
      charChanges?: DiffBlock['charChanges'],
    ) => {
      const content = (side === 'before' ? beforeLines : afterLines)[index];
      const type = side === 'before' ? 'removed' : 'added';
      lineChanges[side].add(index);
      unifiedBlocks.push({
        lineNumber: index,
        content,
        type,
        correspondingLine,
        charChanges: charChanges ?? [{ value: content, type }],
      });
    };

    let beforeIndex = 0;
    let afterIndex = 0;

    while (beforeIndex < beforeLines.length || afterIndex < afterLines.length) {
      const before = beforeLines[beforeIndex];
      const after = afterLines[afterIndex];

      if (before === after) {
        unifiedBlocks.push({
          lineNumber: afterIndex,
          content: after,
          type: 'unchanged',
          correspondingLine: beforeIndex,
        });
        beforeIndex++;
        afterIndex++;
        continue;
      }

      const nearbyMatch = findNearbyMatch(beforeLines, afterLines, beforeIndex, afterIndex);

      if (nearbyMatch) {
        const { side, offset } = nearbyMatch;

        for (let line = 0; line < offset; line++) {
          if (side === 'before') {
            addLine(side, beforeIndex++, afterIndex);
          } else {
            addLine(side, afterIndex++, beforeIndex);
          }
        }

        continue;
      }

      if (before !== undefined && after !== undefined) {
        const { prefix, beforeMiddle, afterMiddle, suffix } = splitChangedText(before, after);

        if (beforeMiddle) {
          addLine('before', beforeIndex++, afterIndex, [
            { value: prefix, type: 'unchanged' },
            { value: beforeMiddle, type: 'removed' },
            { value: suffix, type: 'unchanged' },
          ]);
        }

        if (afterMiddle) {
          addLine('after', afterIndex++, beforeIndex - 1, [
            { value: prefix, type: 'unchanged' },
            { value: afterMiddle, type: 'added' },
            { value: suffix, type: 'unchanged' },
          ]);
        }

        continue;
      }

      if (before !== undefined) {
        addLine('before', beforeIndex++, afterIndex);
      } else {
        addLine('after', afterIndex++, beforeIndex - 1);
      }
    }

    // Sort blocks by line number
    const processedBlocks = unifiedBlocks.sort((a, b) => a.lineNumber - b.lineNumber);

    return {
      beforeLines,
      afterLines,
      hasChanges: lineChanges.before.size > 0 || lineChanges.after.size > 0,
      lineChanges,
      unifiedBlocks: processedBlocks,
      isBinary: false,
    };
  } catch (error) {
    console.error('Error processing changes:', error);
    return {
      beforeLines: [],
      afterLines: [],
      hasChanges: false,
      lineChanges: { before: new Set(), after: new Set() },
      unifiedBlocks: [],
      error: true,
      isBinary: false,
    };
  }
}

function findNearbyMatch(beforeLines: string[], afterLines: string[], beforeIndex: number, afterIndex: number) {
  for (
    let offset = 1;
    offset <= 3 && beforeIndex + offset < beforeLines.length && afterIndex + offset < afterLines.length;
    offset++
  ) {
    if (beforeLines[beforeIndex + offset] === afterLines[afterIndex]) {
      return { side: 'before', offset } as const;
    }

    if (beforeLines[beforeIndex] === afterLines[afterIndex + offset]) {
      return { side: 'after', offset } as const;
    }
  }

  return undefined;
}

function splitChangedText(before: string, after: string) {
  let prefixLength = 0;

  while (prefixLength < before.length && prefixLength < after.length && before[prefixLength] === after[prefixLength]) {
    prefixLength++;
  }

  let suffixLength = 0;

  while (
    suffixLength < before.length - prefixLength &&
    suffixLength < after.length - prefixLength &&
    before[before.length - 1 - suffixLength] === after[after.length - 1 - suffixLength]
  ) {
    suffixLength++;
  }

  return {
    prefix: before.slice(0, prefixLength),
    beforeMiddle: before.slice(prefixLength, before.length - suffixLength),
    afterMiddle: after.slice(prefixLength, after.length - suffixLength),
    suffix: before.slice(before.length - suffixLength),
  };
}
