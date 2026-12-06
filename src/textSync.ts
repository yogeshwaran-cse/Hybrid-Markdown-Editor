export type LineEnding = 'LF' | 'CRLF';

export interface MinimalTextChange {
  start: number;
  end: number;
  insert: string;
}

/**
 * Normalizes CRLF and lone CR line endings to LF for CodeMirror state.
 */
export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n?/g, '\n');
}

/**
 * Converts LF line endings back to the document's native line ending style.
 */
export function applyLineEnding(lfText: string, eol: LineEnding): string {
  if (eol === 'CRLF') {
    return lfText.replace(/\r?\n/g, '\r\n');
  }
  return lfText;
}

/**
 * Computes a single minimal prefix/suffix replacement between `oldText` and `newText`.
 * Avoids splitting CRLF pairs at boundaries so VS Code range edits stay clean.
 */
export function computeMinimalTextChange(
  oldText: string,
  newText: string
): MinimalTextChange | null {
  if (oldText === newText) {
    return null;
  }

  const oldLen = oldText.length;
  const newLen = newText.length;
  const minLen = Math.min(oldLen, newLen);

  let prefix = 0;
  while (prefix < minLen && oldText.charCodeAt(prefix) === newText.charCodeAt(prefix)) {
    prefix++;
  }

  // Avoid splitting a CRLF sequence at the prefix boundary.
  if (
    prefix > 0 &&
    oldText.charCodeAt(prefix - 1) === 13 &&
    ((prefix < oldLen && oldText.charCodeAt(prefix) === 10) ||
      (prefix < newLen && newText.charCodeAt(prefix) === 10))
  ) {
    prefix--;
  }

  let suffix = 0;
  const maxSuffix = minLen - prefix;
  while (
    suffix < maxSuffix &&
    oldText.charCodeAt(oldLen - 1 - suffix) === newText.charCodeAt(newLen - 1 - suffix)
  ) {
    suffix++;
  }

  // Avoid splitting a CRLF sequence at the suffix boundary.
  if (
    suffix > 0 &&
    oldText.charCodeAt(oldLen - suffix) === 10 &&
    ((oldLen - suffix - 1 >= prefix && oldText.charCodeAt(oldLen - suffix - 1) === 13) ||
      (newLen - suffix - 1 >= prefix && newText.charCodeAt(newLen - suffix - 1) === 13))
  ) {
    suffix--;
  }

  return {
    start: prefix,
    end: oldLen - suffix,
    insert: newText.slice(prefix, newLen - suffix),
  };
}

/**
 * Validates and classifies a clicked Markdown link target.
 */
export function classifyLinkTarget(
  rawUrl: string
): { kind: 'external'; url: string } | { kind: 'relative'; path: string; fragment?: string } | { kind: 'unsafe' } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { kind: 'unsafe' };
  }

  // Reject dangerous or unsupported inline schemes.
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:') ||
    lower.startsWith('command:')
  ) {
    return { kind: 'unsafe' };
  }

  if (lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('mailto:')) {
    return { kind: 'external', url: trimmed };
  }

  // Separate optional hash fragment from relative file path.
  const hashIndex = trimmed.indexOf('#');
  if (hashIndex === 0) {
    return { kind: 'relative', path: '', fragment: trimmed.slice(1) };
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return { kind: 'unsafe' };
  }

  if (hashIndex > 0) {
    return {
      kind: 'relative',
      path: trimmed.slice(0, hashIndex),
      fragment: trimmed.slice(hashIndex + 1),
    };
  }

  return { kind: 'relative', path: trimmed };
}
