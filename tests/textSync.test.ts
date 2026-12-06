import { describe, expect, it } from 'vitest';
import {
  applyLineEnding,
  classifyLinkTarget,
  computeMinimalTextChange,
  normalizeLineEndings,
} from '../src/textSync';

function applyChange(text: string, change: { start: number; end: number; insert: string } | null): string {
  if (!change) {
    return text;
  }
  return text.slice(0, change.start) + change.insert + text.slice(change.end);
}

describe('normalizeLineEndings and applyLineEnding', () => {
  it('normalizes CRLF and CR to LF', () => {
    expect(normalizeLineEndings('a\r\nb\rc\nd')).toBe('a\nb\nc\nd');
  });

  it('converts LF to CRLF when target eol is CRLF', () => {
    expect(applyLineEnding('a\nb\nc', 'CRLF')).toBe('a\r\nb\r\nc');
    expect(applyLineEnding('a\nb\nc', 'LF')).toBe('a\nb\nc');
  });
});

describe('computeMinimalTextChange', () => {
  it('returns null when strings match', () => {
    expect(computeMinimalTextChange('hello\nworld', 'hello\nworld')).toBeNull();
  });

  it('computes minimal middle insertion and deletion', () => {
    const oldText = '# Title\n\nHello world!\n';
    const newText = '# Title\n\nHello Markdown world!\n';
    const change = computeMinimalTextChange(oldText, newText);

    expect(change).toEqual({
      start: 15,
      end: 15,
      insert: 'Markdown ',
    });
    expect(applyChange(oldText, change)).toBe(newText);
  });

  it('never splits CRLF pairs at prefix or suffix boundaries', () => {
    const cases: Array<[string, string]> = [
      ['a\r\nb', 'a\r\n\r\nb'],
      ['a\r\nb', 'a\r\nc\r\nb'],
      ['x\r\n', 'x\r'],
      ['hello\r\nworld', 'hello\r\n'],
      ['', 'first\r\nsecond'],
      ['first\r\nsecond', ''],
      ['emoji 🚀\r\nline', 'emoji ✨\r\nline'],
    ];

    for (const [oldText, newText] of cases) {
      const change = computeMinimalTextChange(oldText, newText);
      expect(applyChange(oldText, change)).toBe(newText);
      if (change) {
        if (change.start > 0 && oldText.charCodeAt(change.start - 1) === 13) {
          expect(oldText.charCodeAt(change.start)).not.toBe(10);
        }
      }
    }
  });
});

describe('classifyLinkTarget', () => {
  it('accepts safe external URLs', () => {
    expect(classifyLinkTarget('https://example.com/docs')).toEqual({
      kind: 'external',
      url: 'https://example.com/docs',
    });
    expect(classifyLinkTarget('http://localhost:3000')).toEqual({
      kind: 'external',
      url: 'http://localhost:3000',
    });
    expect(classifyLinkTarget('mailto:dev@example.com')).toEqual({
      kind: 'external',
      url: 'mailto:dev@example.com',
    });
  });

  it('classifies relative file and anchor links', () => {
    expect(classifyLinkTarget('./guide.md')).toEqual({
      kind: 'relative',
      path: './guide.md',
    });
    expect(classifyLinkTarget('docs/readme.md#setup')).toEqual({
      kind: 'relative',
      path: 'docs/readme.md',
      fragment: 'setup',
    });
    expect(classifyLinkTarget('#section')).toEqual({
      kind: 'relative',
      path: '',
      fragment: 'section',
    });
  });

  it('rejects unsafe schemes', () => {
    expect(classifyLinkTarget('javascript:alert(1)')).toEqual({ kind: 'unsafe' });
    expect(classifyLinkTarget('command:workbench.action.files.save')).toEqual({ kind: 'unsafe' });
    expect(classifyLinkTarget('data:text/html,<script>')).toEqual({ kind: 'unsafe' });
    expect(classifyLinkTarget('   ')).toEqual({ kind: 'unsafe' });
  });
});
