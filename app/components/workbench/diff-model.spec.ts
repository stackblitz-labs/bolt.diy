import { expect, it } from 'vitest';
import { processChanges } from './diff-model';

it('ignores line-ending and trailing whitespace differences', () => {
  const result = processChanges('first  \r\nsecond\r\n', 'first\nsecond\n');
  expect(result.hasChanges).toBe(false);
  expect(result.beforeLines).toEqual(['first', 'second', '']);
  expect(result.afterLines).toEqual(result.beforeLines);
});

it('aligns nearby matching lines and retains their corresponding line numbers', () => {
  const result = processChanges('one\ntwo\nthree\nfour', 'one\ninserted\ntwo\nthree\nfour');
  expect(result.lineChanges.before).toEqual(new Set());
  expect(result.lineChanges.after).toEqual(new Set([1]));
  expect(result.unifiedBlocks[1]).toMatchObject({
    content: 'inserted',
    lineNumber: 1,
    correspondingLine: 1,
    type: 'added',
  });
  expect(result.unifiedBlocks[2]).toMatchObject({
    content: 'two',
    lineNumber: 2,
    correspondingLine: 1,
    type: 'unchanged',
  });
});

it('highlights only the changed text between shared edges', () => {
  const result = processChanges('count = one;', 'count = two;');
  expect(result.unifiedBlocks.map((block) => block.charChanges)).toEqual([
    [
      { value: 'count = ', type: 'unchanged' },
      { value: 'one', type: 'removed' },
      { value: ';', type: 'unchanged' },
    ],
    [
      { value: 'count = ', type: 'unchanged' },
      { value: 'two', type: 'added' },
      { value: ';', type: 'unchanged' },
    ],
  ]);
});
