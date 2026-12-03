import { WORK_DIR } from '~/utils/constants';

const TOOL_CALL_OPEN = '<|tool_call_start|>';
const TOOL_CALL_CLOSE = '<|tool_call_end|>';
const XML_TOOL_CALL_OPEN = '<tool_call>';
const XML_TOOL_CALL_CLOSE = '</tool_call>';

const UNSUPPORTED_TOOL_CALL_NOTICE =
  'The selected model returned an unsupported tool call instead of a Bolt file action. Choose a model with tool-calling support or ask it to use a Bolt artifact.';

const TOOL_CALL_MARKERS = [
  { open: TOOL_CALL_OPEN, close: TOOL_CALL_CLOSE, type: 'native' as const },
  { open: XML_TOOL_CALL_OPEN, close: XML_TOOL_CALL_CLOSE, type: 'xml' as const },
];

const ESCAPED_CHARACTERS: Record<string, string> = {
  '0': '\0',
  b: '\b',
  f: '\f',
  n: '\n',
  r: '\r',
  t: '\t',
  v: '\v',
  '\\': '\\',
  "'": "'",
  '"': '"',
};
export interface TextFileWrite {
  filePath: string;
  content: string;
}

function readQuotedString(source: string, start: number): { value: string; next: number } | undefined {
  const quote = source[start];

  if (quote !== "'" && quote !== '"') {
    return undefined;
  }

  let value = '';

  for (let index = start + 1; index < source.length; index++) {
    const char = source[index];

    if (char === quote) {
      return { value, next: index + 1 };
    }

    if (char !== '\\') {
      value += char;
      continue;
    }

    const escaped = source[++index];

    if (escaped === undefined) {
      return undefined;
    }

    value += ESCAPED_CHARACTERS[escaped] ?? escaped;
  }

  return undefined;
}

function decodeEscapedText(source: string): string {
  let value = '';

  for (let index = 0; index < source.length; index++) {
    const char = source[index];

    if (char !== '\\' || index + 1 >= source.length) {
      value += char;
      continue;
    }

    const escaped = source[++index];

    value += ESCAPED_CHARACTERS[escaped] ?? escaped;
  }

  return value;
}

function skipWhitespace(source: string, start: number) {
  let index = start;

  while (index < source.length && /\s/.test(source[index])) {
    index++;
  }

  return index;
}

function parseWriteCall(source: string, start: number): { write: TextFileWrite; next: number } | undefined {
  const name = source.slice(start).match(/^write\s*\(/i);

  if (!name) {
    return undefined;
  }

  let index = start + name[0].length;
  let filePath: string | undefined;
  let content: string | undefined;

  while (index < source.length) {
    index = skipWhitespace(source, index);

    if (source[index] === ')') {
      index++;
      break;
    }

    const keyMatch = source.slice(index).match(/^([A-Za-z_][\w]*)\s*=/);

    if (!keyMatch) {
      return undefined;
    }

    const key = keyMatch[1];
    index += keyMatch[0].length;
    index = skipWhitespace(source, index);

    const parsedValue = readQuotedString(source, index);

    if (!parsedValue) {
      return undefined;
    }

    if (key === 'filePath' || key === 'path') {
      filePath = parsedValue.value;
    } else if (key === 'content') {
      content = parsedValue.value;
    }

    index = skipWhitespace(source, parsedValue.next);

    if (source[index] === ',') {
      index++;
      continue;
    }

    if (source[index] === ')') {
      index++;
      break;
    }

    return undefined;
  }

  if (!filePath || content === undefined || source[index - 1] !== ')') {
    return undefined;
  }

  const normalizedPath = normalizeProjectFilePath(filePath);

  if (!normalizedPath) {
    return undefined;
  }

  return { write: { filePath: normalizedPath, content }, next: index };
}

function parseLooseWriteCall(source: string): TextFileWrite | undefined {
  let block = source.trim();

  if (block.startsWith('[') && block.endsWith(']')) {
    block = block.slice(1, -1).trim();
  }

  const call = block.match(/^write\s*\(([\s\S]*)\)\s*$/i);

  if (!call) {
    return undefined;
  }

  const body = call[1].trimEnd();
  const args = body.match(/^\s*(?:filePath|path)\s*=\s*(['"])(.*?)\1\s*,\s*content\s*=\s*(['"])([\s\S]*)\3\s*$/i);

  if (!args) {
    return undefined;
  }

  const filePath = normalizeProjectFilePath(args[2]);
  const content = decodeEscapedText(args[4].slice(0, -1));

  return filePath ? { filePath, content } : undefined;
}

function normalizeProjectFilePath(filePath: string): string | undefined {
  const path = filePath.trim().replace(/\\/g, '/');
  const relative = path.startsWith(`${WORK_DIR}/`) ? path.slice(WORK_DIR.length + 1) : path;

  if (!relative || relative.startsWith('/') || relative.split('/').some((segment) => segment === '..')) {
    return undefined;
  }

  const normalized = relative
    .split('/')
    .filter((segment) => segment && segment !== '.')
    .join('/');

  if (!normalized || !/^[A-Za-z0-9_./-]+$/.test(normalized)) {
    return undefined;
  }

  return `${WORK_DIR}/${normalized}`;
}

function parseXmlFileCall(callBlock: string): TextFileWrite[] {
  const functionMatch = callBlock.match(/<function\s*=\s*([^>\s]+)\s*>/i);

  if (!functionMatch) {
    return [];
  }

  const functionName = functionMatch[1].toLowerCase();
  const functionBody = callBlock.slice(functionMatch.index! + functionMatch[0].length);
  const jsonBody = functionBody.match(/^\s*(\{[\s\S]*\})\s*<\/function\s*>/);

  if (jsonBody) {
    try {
      const args = JSON.parse(jsonBody[1]) as Record<string, unknown>;
      const filePath = args.filePath ?? args.file_path ?? args.path;
      const content = args.body ?? args.content ?? args.code;

      if (typeof filePath === 'string' && typeof content === 'string') {
        const normalizedPath = normalizeProjectFilePath(filePath);

        return normalizedPath ? [{ filePath: normalizedPath, content }] : [];
      }
    } catch {
      return [];
    }
  }

  if (!['file', 'write', 'write_file', 'writefile'].includes(functionName)) {
    return [];
  }

  const parameters = new Map<string, string>();
  const parameterPattern = /<parameter\s*=\s*([^>\s]+)\s*>([\s\S]*?)(?=<parameter\s*=|<\/function\s*>|$)/gi;

  let parameterMatch: RegExpExecArray | null;

  while ((parameterMatch = parameterPattern.exec(functionBody)) !== null) {
    const key = parameterMatch[1].toLowerCase();

    const value = parameterMatch[2]
      .replace(/<\/parameter\s*>\s*$/i, '')
      .replace(/^\r?\n/, '')
      .replace(/\r?\n$/, '');
    parameters.set(key, value);
  }

  const filePath = parameters.get('filepath') ?? parameters.get('file_path') ?? parameters.get('path');
  const content = parameters.get('body') ?? parameters.get('content') ?? parameters.get('code');

  if (!filePath || content === undefined) {
    return [];
  }

  const normalizedPath = normalizeProjectFilePath(filePath);

  return normalizedPath ? [{ filePath: normalizedPath, content }] : [];
}

function parseWriteCalls(callBlock: string): TextFileWrite[] {
  const writes: TextFileWrite[] = [];

  let index = 0;

  while (index < callBlock.length) {
    index = skipWhitespace(callBlock, index);

    while (callBlock[index] === '[' || callBlock[index] === ']' || callBlock[index] === ',') {
      index = skipWhitespace(callBlock, index + 1);
    }

    if (index >= callBlock.length) {
      break;
    }

    const parsedCall = parseWriteCall(callBlock, index);

    if (!parsedCall) {
      return [];
    }

    writes.push(parsedCall.write);
    index = parsedCall.next;
  }

  return writes;
}

function findNextToolCall(input: string, cursor: number) {
  let nextCall: ((typeof TOOL_CALL_MARKERS)[number] & { index: number }) | undefined;

  for (const marker of TOOL_CALL_MARKERS) {
    const index = input.indexOf(marker.open, cursor);

    if (index !== -1 && (!nextCall || index < nextCall.index)) {
      nextCall = { ...marker, index };
    }
  }

  return nextCall;
}

export function normalizeTextToolCalls(
  input: string,
  isFinal: boolean,
  renderWrites: (key: string, writes: TextFileWrite[]) => string,
): string {
  let normalized = '';
  let cursor = 0;

  while (cursor < input.length) {
    const nextCall = findNextToolCall(input, cursor);

    if (!nextCall) {
      // Hide a marker while it is arriving a few characters at a time.
      for (const marker of TOOL_CALL_MARKERS) {
        for (let length = Math.min(marker.open.length - 1, input.length - cursor); length > 0; length--) {
          const suffix = input.slice(-length);

          if (marker.open.startsWith(suffix)) {
            return (
              normalized + input.slice(cursor, input.length - length) + (isFinal ? UNSUPPORTED_TOOL_CALL_NOTICE : '')
            );
          }
        }
      }

      return normalized + input.slice(cursor);
    }

    const callStart = nextCall.index;
    normalized += input.slice(cursor, callStart);

    const blockStart = callStart + nextCall.open.length;
    const callEnd = input.indexOf(nextCall.close, blockStart);

    if (callEnd === -1) {
      return normalized + (isFinal ? UNSUPPORTED_TOOL_CALL_NOTICE : '');
    }

    const callBlock = input.slice(blockStart, callEnd);
    const writes = nextCall.type === 'xml' ? parseXmlFileCall(callBlock) : parseWriteCalls(callBlock);

    if (writes.length === 0) {
      const looseWrite = nextCall.type === 'native' ? parseLooseWriteCall(callBlock) : undefined;

      if (looseWrite) {
        writes.push(looseWrite);
      } else {
        normalized += UNSUPPORTED_TOOL_CALL_NOTICE;
      }
    }

    if (writes.length > 0) {
      const cacheKey = callStart + ':' + nextCall.type + ':' + callBlock;
      normalized += renderWrites(cacheKey, writes);
    }

    cursor = callEnd + nextCall.close.length;
  }

  return normalized;
}
