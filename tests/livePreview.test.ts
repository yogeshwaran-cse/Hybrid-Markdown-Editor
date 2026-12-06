// @vitest-environment jsdom
import fs from 'node:fs';
import path from 'node:path';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { GFM } from '@lezer/markdown';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  cycleLineHeading,
  insertCodeBlock,
  insertMarkdownLink,
  toggleInlineWrap,
  toggleLinePrefix,
} from '../webview/formatting';
import {
  createLivePreviewExtension,
  setEditorFocusEffect,
  setEditorModeEffect,
} from '../webview/livePreviewPlugin';
import { ResourceBridge } from '../webview/types';
import { parseMarkdownTable } from '../webview/widgets';

const activeViews: EditorView[] = [];

afterEach(() => {
  while (activeViews.length > 0) {
    activeViews.pop()!.destroy();
  }
  document.body.innerHTML = '';
});

function createTestView(doc: string): {
  view: EditorView;
  openedLinks: string[];
  parent: HTMLElement;
} {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  const openedLinks: string[] = [];

  const bridge: ResourceBridge = {
    resolveImageSrc: (src) => src,
    openLink: (url) => openedLinks.push(url),
  };

  const state = EditorState.create({
    doc,
    selection: { anchor: doc.length },
    extensions: [
      markdown({ base: markdownLanguage, extensions: GFM }),
      createLivePreviewExtension(bridge),
    ],
  });

  const view = new EditorView({ state, parent });
  activeViews.push(view);
  return { view, openedLinks, parent };
}

describe('parseMarkdownTable', () => {
  it('parses headers, column alignments, and body rows', () => {
    const raw = [
      '| Feature | Native | Webview | Priority |',
      '| :--- | :---: | :---: | ---: |',
      '| Headings | Limited | Full | High |',
      '| Checkboxes | No | Yes | High |',
    ].join('\n');

    const parsed = parseMarkdownTable(raw);
    expect(parsed).toEqual({
      headers: ['Feature', 'Native', 'Webview', 'Priority'],
      alignments: ['left', 'center', 'center', 'right'],
      rows: [
        ['Headings', 'Limited', 'Full', 'High'],
        ['Checkboxes', 'No', 'Yes', 'High'],
      ],
    });
  });
});

describe('Live Preview Extension against dummy.md', () => {
  const dummyPath = path.resolve(__dirname, '../dummy.md');
  const dummyText = fs.readFileSync(dummyPath, 'utf8').replace(/\r\n/g, '\n');

  it('sweeps cursor across every line of dummy.md without decoration errors', () => {
    const { view } = createTestView(dummyText);
    const totalLines = view.state.doc.lines;
    expect(totalLines).toBeGreaterThan(100);

    for (let ln = 1; ln <= totalLines; ln++) {
      const line = view.state.doc.line(ln);
      expect(() => {
        view.dispatch({ selection: { anchor: line.from } });
        if (line.length > 0) {
          view.dispatch({ selection: { anchor: line.from + Math.floor(line.length / 2) } });
        }
      }).not.toThrow();
    }
  });

  it('hides heading mark when cursor is away and reveals it on cursor focus', () => {
    const { view, parent } = createTestView(dummyText);

    // Cursor is at end of document: heading line 1 should render without visible "# "
    const firstLineEl = parent.querySelector('.cm-heading-1');
    expect(firstLineEl).not.toBeNull();
    expect(firstLineEl!.textContent).toBe('Dummy Markdown Test Document');

    // Move cursor into line 1: raw "# " should reappear
    view.dispatch({ selection: { anchor: 3 } });
    const revealedLineEl = parent.querySelector('.cm-heading-1');
    expect(revealedLineEl!.textContent).toBe('# Dummy Markdown Test Document');
  });

  it('toggles bold syntax visibility based on cursor overlap', () => {
    const { view, parent } = createTestView('Hello **bold** world\n\nSecond line');

    // Cursor at end -> bold marks hidden
    expect(parent.querySelector('.cm-strong')!.textContent).toBe('bold');

    // Move cursor inside **bold**
    view.dispatch({ selection: { anchor: 9 } });
    expect(parent.querySelector('.cm-strong')!.textContent).toBe('**bold**');
  });

  it('renders <kbd> tags cleanly and reveals raw HTML on cursor focus', () => {
    const { view, parent } = createTestView('Press <kbd>Ctrl</kbd> + <kbd>S</kbd>\n\nOther');

    const kbdEls = parent.querySelectorAll('.cm-kbd');
    expect(kbdEls).toHaveLength(2);
    expect(kbdEls[0].textContent).toBe('Ctrl');
    expect(kbdEls[1].textContent).toBe('S');

    view.dispatch({ selection: { anchor: 10 } });
    expect(parent.querySelectorAll('.cm-kbd')).toHaveLength(1); // Only <kbd>S</kbd> remains rendered
  });

  it('renders interactive task checkboxes and toggles underlying markdown on click', () => {
    const { view, parent } = createTestView('- [ ] Write tests\n- [x] Done task\n\nTail');

    const checkboxes = parent.querySelectorAll<HTMLInputElement>('input.hm-checkbox');
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0].checked).toBe(false);
    expect(checkboxes[1].checked).toBe(true);

    checkboxes[0].click();
    expect(view.state.doc.toString()).toContain('- [x] Write tests');
  });

  it('renders GFM tables as HTML tables when cursor is away and reveals markdown on focus', () => {
    const tableStart = dummyText.indexOf('| Feature |');
    const tableEnd = dummyText.indexOf('\n---', tableStart);
    const section = `${dummyText.slice(tableStart, tableEnd)}\n\nOutside line`;
    const { view, parent } = createTestView(section);

    const table = parent.querySelector('table.hm-table');
    expect(table).not.toBeNull();
    const headers = Array.from(table!.querySelectorAll('thead th')).map((th) => th.textContent);
    expect(headers).toEqual(['Feature', 'Native Decorations', 'Custom Editor Webview', 'Priority']);

    const alignments = Array.from(table!.querySelectorAll('thead th')).map(
      (th) => (th as HTMLElement).style.textAlign
    );
    expect(alignments).toEqual(['left', 'center', 'center', 'right']);

    // Move cursor onto the table line
    view.dispatch({ selection: { anchor: 3 } });
    expect(parent.querySelector('table.hm-table')).toBeNull();
    expect(parent.querySelector('.cm-table-source-line')).not.toBeNull();
  });

  it('renders fenced code block header and reveals fences when cursor enters block', () => {
    const codeStart = dummyText.indexOf('```typescript');
    const codeEnd = dummyText.indexOf('\n---', codeStart);
    const section = `${dummyText.slice(codeStart, codeEnd)}\n\nOutside line`;
    const { view, parent } = createTestView(section);

    const codeHeaders = Array.from(parent.querySelectorAll('.hm-code-lang')).map(
      (el) => el.textContent
    );
    expect(codeHeaders).toContain('typescript');
    expect(codeHeaders).toContain('json');

    const tsOffset = section.indexOf('export function greet');
    view.dispatch({ selection: { anchor: tsOffset } });
    const remainingHeaders = Array.from(parent.querySelectorAll('.hm-code-lang')).map(
      (el) => el.textContent
    );
    expect(remainingHeaders).not.toContain('typescript');
    expect(remainingHeaders).toContain('json');

    // Clicking the remaining json code header should focus & reveal the json fence too
    const jsonHeader = parent.querySelector<HTMLElement>('.hm-code-header');
    expect(jsonHeader).not.toBeNull();
    jsonHeader!.click();
    const afterClickHeaders = Array.from(parent.querySelectorAll('.hm-code-lang')).map(
      (el) => el.textContent
    );
    expect(afterClickHeaders).toEqual(['typescript']);
  });

  it('renders images when cursor is away and reveals syntax on cursor focus', () => {
    const imgStart = dummyText.indexOf('![VS Code Custom Editor Placeholder]');
    const imgLineEnd = dummyText.indexOf('\n', imgStart);
    const section = `${dummyText.slice(imgStart, imgLineEnd)}\n\nOutside line`;
    const { view, parent } = createTestView(section);

    const imgs = parent.querySelectorAll<HTMLImageElement>('img.hm-image');
    expect(imgs.length).toBe(1);
    expect(imgs[0].alt).toBe('VS Code Custom Editor Placeholder');

    view.dispatch({ selection: { anchor: 5 } });
    expect(parent.querySelectorAll('img.hm-image')).toHaveLength(0);
  });

  it('never reveals raw syntax when switched to Pure Preview mode', () => {
    const snippet = [
      '# Dummy Markdown Test Document',
      '',
      '| Feature | Priority |',
      '| :--- | ---: |',
      '| Preview | High |',
    ].join('\n');
    const { view, parent } = createTestView(snippet);
    view.dispatch({
      effects: setEditorModeEffect.of('preview'),
      selection: { anchor: 3 },
    });

    expect(parent.querySelector('.cm-heading-1')!.textContent).toBe('Dummy Markdown Test Document');
    expect(parent.querySelector('table.hm-table')).not.toBeNull();
  });

  it('supports inline KaTeX math rendering', () => {
    const { parent } = createTestView('Euler: $e^{i\\pi} + 1 = 0$\n\nPrice is $100.');
    const mathEl = parent.querySelector('.hm-math-inline');
    expect(mathEl).not.toBeNull();
    expect(parent.textContent).toContain('$100.');
  });

  it('supports block KaTeX math rendering and cursor reveal', () => {
    const { view, parent } = createTestView('$$\nE = mc^2\n$$\n\nParagraph');
    expect(parent.querySelector('.hm-math-block')).not.toBeNull();

    view.dispatch({ selection: { anchor: 5 } });
    expect(parent.querySelector('.hm-math-block')).toBeNull();
  });

  it('renders nested blockquotes with depth classes and reveals > on cursor line', () => {
    const quoteDoc = '> Outer quote\n>\n> > Nested quote\n\nTail';
    const { view, parent } = createTestView(quoteDoc);

    expect(parent.querySelector('.cm-blockquote-d1')!.textContent).toBe('Outer quote');
    expect(parent.querySelector('.cm-blockquote-d2')!.textContent).toBe('Nested quote');

    // Cursor onto nested quote line reveals "> > "
    const nestedOffset = quoteDoc.indexOf('Nested quote');
    view.dispatch({ selection: { anchor: nestedOffset } });
    expect(parent.querySelector('.cm-blockquote-d2')!.textContent).toBe('> > Nested quote');
    // Line 1 remains rendered without ">"
    expect(parent.querySelector('.cm-blockquote-d1')!.textContent).toBe('Outer quote');
  });

  it('hides escape backslashes and renders horizontal rules when cursor is away', () => {
    const doc = 'Escaped \\*asterisks\\*\n\n---\n\nEnd';
    const { view, parent } = createTestView(doc);

    expect(parent.querySelector('.cm-line')!.textContent).toBe('Escaped *asterisks*');
    expect(parent.querySelector('hr.hm-hr')).not.toBeNull();

    view.dispatch({ selection: { anchor: 9 } });
    expect(parent.querySelector('.cm-line')!.textContent).toBe('Escaped \\*asterisks*');

    view.dispatch({ selection: { anchor: 20 } });
    expect(parent.querySelector('.cm-line')!.textContent).toBe('Escaped *asterisks\\*');
  });

  it('hides link syntax, opens links via action button or Pure Preview click', () => {
    const doc = 'Visit [VS Code](https://code.visualstudio.com "Docs") now\n\nEnd';
    const { view, parent, openedLinks } = createTestView(doc);

    const linkSpan = parent.querySelector('.cm-link');
    expect(linkSpan).not.toBeNull();
    expect(linkSpan!.textContent).toBe('VS Code');

    const openBtn = parent.querySelector<HTMLButtonElement>('.hm-link-open-btn');
    expect(openBtn).not.toBeNull();
    openBtn!.click();
    expect(openedLinks).toEqual(['https://code.visualstudio.com']);

    view.dispatch({ effects: setEditorModeEffect.of('preview') });
    expect(parent.querySelector('.hm-link-open-btn')).toBeNull();
    const previewLinkSpan = parent.querySelector('.cm-link')!;
    previewLinkSpan.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(openedLinks).toEqual([
      'https://code.visualstudio.com',
      'https://code.visualstudio.com',
    ]);
  });

  it('renders cleanly when unfocused even if cursor is on line 1', () => {
    const { view, parent } = createTestView('# Title\n\nBody');
    view.dispatch({
      selection: { anchor: 0 },
      effects: setEditorFocusEffect.of(false),
    });
    expect(parent.querySelector('.cm-heading-1')!.textContent).toBe('Title');

    view.dispatch({ effects: setEditorFocusEffect.of(true) });
    expect(parent.querySelector('.cm-heading-1')!.textContent).toBe('# Title');
  });
});

describe('Formatting commands', () => {
  it('toggles bold wrapping around selection', () => {
    const { view } = createTestView('hello world');
    view.dispatch({ selection: { anchor: 6, head: 11 } });
    toggleInlineWrap(view, '**');
    expect(view.state.doc.toString()).toBe('hello **world**');

    toggleInlineWrap(view, '**');
    expect(view.state.doc.toString()).toBe('hello world');
  });

  it('inserts markdown link and selects placeholder URL', () => {
    const { view } = createTestView('read docs');
    view.dispatch({ selection: { anchor: 5, head: 9 } });
    insertMarkdownLink(view);
    expect(view.state.doc.toString()).toBe('read [docs](https://)');
    const sel = view.state.selection.main;
    expect(view.state.doc.sliceString(sel.from, sel.to)).toBe('https://');
  });

  it('cycles heading levels and toggles line prefixes', () => {
    const { view } = createTestView('My Heading');
    view.dispatch({ selection: { anchor: 0 } });
    cycleLineHeading(view);
    expect(view.state.doc.toString()).toBe('# My Heading');
    cycleLineHeading(view);
    expect(view.state.doc.toString()).toBe('## My Heading');

    toggleLinePrefix(view, '> ');
    expect(view.state.doc.toString()).toBe('> ## My Heading');
    toggleLinePrefix(view, '> ');
    expect(view.state.doc.toString()).toBe('## My Heading');
  });

  it('inserts fenced code blocks', () => {
    const { view } = createTestView('const a = 1;');
    view.dispatch({ selection: { anchor: 0, head: 12 } });
    insertCodeBlock(view);
    expect(view.state.doc.toString()).toBe('```\nconst a = 1;\n```');
  });
});
