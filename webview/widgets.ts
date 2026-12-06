import { EditorView, WidgetType } from '@codemirror/view';
import katex from 'katex';
import mermaid from 'mermaid';
import { EditorMode, ResourceBridge } from './types';

let mermaidInitializedTheme: 'dark' | 'default' | null = null;
let mermaidCounter = 0;

function detectDarkTheme(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  return (
    document.body.classList.contains('vscode-dark') ||
    document.body.classList.contains('vscode-high-contrast')
  );
}

function ensureMermaidInitialized(): void {
  const targetTheme = detectDarkTheme() ? 'dark' : 'default';
  if (mermaidInitializedTheme !== targetTheme) {
    mermaid.initialize({
      startOnLoad: false,
      theme: targetTheme,
      securityLevel: 'strict',
    });
    mermaidInitializedTheme = targetTheme;
  }
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderInlineMarkdownToFragment(
  text: string,
  bridge: ResourceBridge,
  mode: EditorMode
): DocumentFragment {
  const frag = document.createDocumentFragment();
  const tokenPattern =
    /(\*\*[^*]+\*\*|__[^_]+__|`[^`]+`|~~[^~]+~~|\*[^*]+\*|_[^_]+_|\[[^\]]+\]\([^)]+\)|https?:\/\/[^\s<]+)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenPattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const token = match[0];

    if (
      (token.startsWith('**') && token.endsWith('**')) ||
      (token.startsWith('__') && token.endsWith('__'))
    ) {
      const strong = document.createElement('strong');
      strong.appendChild(renderInlineMarkdownToFragment(token.slice(2, -2), bridge, mode));
      frag.appendChild(strong);
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      const del = document.createElement('del');
      del.appendChild(renderInlineMarkdownToFragment(token.slice(2, -2), bridge, mode));
      frag.appendChild(del);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      const code = document.createElement('code');
      code.className = 'hm-inline-code-cell';
      code.textContent = token.slice(1, -1);
      frag.appendChild(code);
    } else if (
      (token.startsWith('*') && token.endsWith('*')) ||
      (token.startsWith('_') && token.endsWith('_'))
    ) {
      const em = document.createElement('em');
      em.appendChild(renderInlineMarkdownToFragment(token.slice(1, -1), bridge, mode));
      frag.appendChild(em);
    } else if (token.startsWith('[') && token.includes('](')) {
      const splitIdx = token.indexOf('](');
      const label = token.slice(1, splitIdx);
      const rawUrlAndTitle = token.slice(splitIdx + 2, -1).trim();
      const url = rawUrlAndTitle.split(/\s+/)[0] || '';
      const anchor = document.createElement('a');
      anchor.className = 'hm-rendered-link';
      anchor.href = '#';
      anchor.title = url;
      anchor.appendChild(renderInlineMarkdownToFragment(label, bridge, mode));
      anchor.addEventListener('mousedown', (e) => {
        if (mode === 'preview' || e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
        }
      });
      anchor.addEventListener('click', (e) => {
        if (mode === 'preview' || e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          bridge.openLink(url);
        }
      });
      frag.appendChild(anchor);
    } else if (/^https?:\/\//i.test(token)) {
      const anchor = document.createElement('a');
      anchor.className = 'hm-rendered-link';
      anchor.href = '#';
      anchor.title = token;
      anchor.textContent = token;
      anchor.addEventListener('mousedown', (e) => {
        if (mode === 'preview' || e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
        }
      });
      anchor.addEventListener('click', (e) => {
        if (mode === 'preview' || e.ctrlKey || e.metaKey) {
          e.preventDefault();
          e.stopPropagation();
          bridge.openLink(token);
        }
      });
      frag.appendChild(anchor);
    } else {
      frag.appendChild(document.createTextNode(token));
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    frag.appendChild(document.createTextNode(text.slice(lastIndex)));
  }

  return frag;
}

export class BulletWidget extends WidgetType {
  constructor(private readonly depth: number) {
    super();
  }

  eq(other: BulletWidget): boolean {
    return this.depth === other.depth;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    span.className = `hm-bullet hm-bullet-d${Math.min(this.depth, 3)}`;
    span.setAttribute('aria-hidden', 'true');
    const glyphs = ['•', '◦', '▪'];
    span.textContent = glyphs[(this.depth - 1) % glyphs.length] ?? '•';
    return span;
  }
}

export class CheckboxWidget extends WidgetType {
  constructor(
    private readonly checked: boolean,
    private readonly from: number,
    private readonly to: number
  ) {
    super();
  }

  eq(other: CheckboxWidget): boolean {
    return this.checked === other.checked && this.from === other.from && this.to === other.to;
  }

  toDOM(view: EditorView): HTMLElement {
    const label = document.createElement('label');
    label.className = 'hm-checkbox-wrap';

    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'hm-checkbox';
    input.checked = this.checked;
    input.setAttribute('aria-label', this.checked ? 'Checked task item' : 'Unchecked task item');

    input.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    input.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const nextToken = this.checked ? '[ ]' : '[x]';
      view.dispatch({
        changes: { from: this.from, to: this.to, insert: nextToken },
      });
    });

    label.appendChild(input);
    return label;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export class HorizontalRuleWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'hm-hr-wrap';
    const line = document.createElement('hr');
    line.className = 'hm-hr';
    wrap.appendChild(line);
    return wrap;
  }
}

export class LinkActionWidget extends WidgetType {
  constructor(
    private readonly url: string,
    private readonly bridge: ResourceBridge
  ) {
    super();
  }

  eq(other: LinkActionWidget): boolean {
    return this.url === other.url;
  }

  toDOM(): HTMLElement {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hm-link-open-btn';
    btn.title = `Open ${this.url}`;
    btn.setAttribute('aria-label', `Open link ${this.url}`);
    btn.textContent = '↗';

    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.bridge.openLink(this.url);
    });

    return btn;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export class CodeHeaderWidget extends WidgetType {
  constructor(
    private readonly language: string,
    private readonly code: string,
    private readonly from: number,
    private readonly mode: EditorMode
  ) {
    super();
  }

  eq(other: CodeHeaderWidget): boolean {
    return (
      this.language === other.language &&
      this.code === other.code &&
      this.from === other.from &&
      this.mode === other.mode
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const bar = document.createElement('div');
    bar.className = 'hm-code-header';

    const lang = document.createElement('span');
    lang.className = 'hm-code-lang';
    lang.textContent = this.language || 'code';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'hm-code-copy-btn';
    copyBtn.textContent = 'Copy';

    copyBtn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });

    copyBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      try {
        await navigator.clipboard.writeText(this.code);
        copyBtn.textContent = 'Copied!';
        setTimeout(() => {
          copyBtn.textContent = 'Copy';
        }, 1500);
      } catch {
        copyBtn.textContent = 'Copy';
      }
    });

    if (this.mode === 'live') {
      bar.title = 'Click to edit code block';
      bar.addEventListener('click', (e) => {
        if (e.target === copyBtn) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({ selection: { anchor: this.from } });
        view.focus();
      });
    }

    bar.appendChild(lang);
    bar.appendChild(copyBtn);
    return bar;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export class CodeFooterWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const footer = document.createElement('div');
    footer.className = 'hm-code-footer';
    footer.setAttribute('aria-hidden', 'true');
    return footer;
  }
}

export class ImageWidget extends WidgetType {
  constructor(
    private readonly src: string,
    private readonly alt: string,
    private readonly from: number,
    private readonly bridge: ResourceBridge,
    private readonly mode: EditorMode
  ) {
    super();
  }

  eq(other: ImageWidget): boolean {
    return (
      this.src === other.src &&
      this.alt === other.alt &&
      this.from === other.from &&
      this.mode === other.mode
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const figure = document.createElement('figure');
    figure.className = 'hm-image-figure';

    const img = document.createElement('img');
    img.className = 'hm-image';
    img.alt = this.alt;
    img.loading = 'lazy';

    const fallback = document.createElement('div');
    fallback.className = 'hm-image-fallback';
    fallback.hidden = true;
    fallback.innerHTML = `<span class="hm-image-fallback-icon">🖼</span><span class="hm-image-fallback-alt">${escapeHtml(
      this.alt || 'Image'
    )}</span><span class="hm-image-fallback-src">${escapeHtml(this.src)}</span>`;

    const applyResolved = (resolved: string | null) => {
      if (!resolved) {
        img.hidden = true;
        fallback.hidden = false;
        return;
      }
      img.src = resolved;
    };

    img.addEventListener('error', () => {
      img.hidden = true;
      fallback.hidden = false;
    });

    img.addEventListener('load', () => {
      img.hidden = false;
      fallback.hidden = true;
    });

    const initial = this.bridge.resolveImageSrc(this.src, (resolvedUri) => {
      applyResolved(resolvedUri);
    });
    if (initial) {
      applyResolved(initial);
    }

    figure.appendChild(img);
    figure.appendChild(fallback);

    if (this.alt) {
      const caption = document.createElement('figcaption');
      caption.className = 'hm-image-caption';
      caption.textContent = this.alt;
      figure.appendChild(caption);
    }

    if (this.mode === 'live') {
      figure.title = 'Click to edit image Markdown';
      figure.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({
          selection: { anchor: this.from + 2 },
        });
        view.focus();
      });
    }

    return figure;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export interface ParsedTable {
  headers: string[];
  alignments: Array<'left' | 'center' | 'right' | null>;
  rows: string[][];
}

function splitMarkdownTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith('|')) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = '';
  let escaped = false;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (escaped) {
      current += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      current += ch;
      escaped = true;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

export function parseMarkdownTable(rawTable: string): ParsedTable | null {
  const lines = rawTable
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
  if (lines.length < 2) {
    return null;
  }

  const headers = splitMarkdownTableRow(lines[0]);
  const delimiterCells = splitMarkdownTableRow(lines[1]);
  const alignments = delimiterCells.map((cell) => {
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) {
      return 'center';
    }
    if (right) {
      return 'right';
    }
    if (left) {
      return 'left';
    }
    return null;
  });

  const rows = lines.slice(2).map((line) => splitMarkdownTableRow(line));
  return { headers, alignments, rows };
}

export class TableWidget extends WidgetType {
  constructor(
    private readonly rawMarkdown: string,
    private readonly from: number,
    private readonly bridge: ResourceBridge,
    private readonly mode: EditorMode
  ) {
    super();
  }

  eq(other: TableWidget): boolean {
    return (
      this.rawMarkdown === other.rawMarkdown &&
      this.from === other.from &&
      this.mode === other.mode
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const wrapper = document.createElement('div');
    wrapper.className = 'hm-table-wrapper';

    const parsed = parseMarkdownTable(this.rawMarkdown);
    if (!parsed) {
      wrapper.textContent = this.rawMarkdown;
      return wrapper;
    }

    const lines = this.rawMarkdown.split('\n');
    const getLineOffset = (lineIndex: number): number => {
      let offset = this.from;
      for (let i = 0; i < lineIndex && i < lines.length; i++) {
        offset += lines[i].length + 1;
      }
      return offset;
    };

    const focusLine = (lineIndex: number) => {
      if (this.mode !== 'live') {
        return;
      }
      const targetOffset = Math.min(getLineOffset(lineIndex) + 2, view.state.doc.length);
      view.dispatch({ selection: { anchor: targetOffset } });
      view.focus();
    };

    const table = document.createElement('table');
    table.className = 'hm-table';

    const thead = document.createElement('thead');
    const headerRow = document.createElement('tr');
    parsed.headers.forEach((cellText, colIdx) => {
      const th = document.createElement('th');
      const align = parsed.alignments[colIdx];
      if (align) {
        th.style.textAlign = align;
      }
      th.appendChild(renderInlineMarkdownToFragment(cellText, this.bridge, this.mode));
      th.addEventListener('click', () => focusLine(0));
      headerRow.appendChild(th);
    });
    thead.appendChild(headerRow);
    table.appendChild(thead);

    if (parsed.rows.length > 0) {
      const tbody = document.createElement('tbody');
      parsed.rows.forEach((rowCells, rowIdx) => {
        const tr = document.createElement('tr');
        for (let colIdx = 0; colIdx < parsed.headers.length; colIdx++) {
          const td = document.createElement('td');
          const align = parsed.alignments[colIdx];
          if (align) {
            td.style.textAlign = align;
          }
          td.appendChild(
            renderInlineMarkdownToFragment(rowCells[colIdx] ?? '', this.bridge, this.mode)
          );
          td.addEventListener('click', () => focusLine(rowIdx + 2));
          tr.appendChild(td);
        }
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
    }

    wrapper.appendChild(table);
    if (this.mode === 'live') {
      wrapper.addEventListener('click', (e) => {
        if (e.target === wrapper || e.target === table) {
          focusLine(0);
        }
      });
    }
    return wrapper;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export class MathWidget extends WidgetType {
  constructor(
    private readonly latex: string,
    private readonly displayMode: boolean,
    private readonly from: number,
    private readonly mode: EditorMode
  ) {
    super();
  }

  eq(other: MathWidget): boolean {
    return (
      this.latex === other.latex &&
      this.displayMode === other.displayMode &&
      this.from === other.from &&
      this.mode === other.mode
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const el = document.createElement(this.displayMode ? 'div' : 'span');
    el.className = this.displayMode ? 'hm-math-block' : 'hm-math-inline';
    try {
      el.innerHTML = katex.renderToString(this.latex, {
        displayMode: this.displayMode,
        throwOnError: false,
      });
    } catch {
      el.textContent = this.displayMode ? `$$${this.latex}$$` : `$${this.latex}$`;
    }

    if (this.mode === 'live') {
      el.title = 'Click to edit math formula';
      el.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({
          selection: { anchor: this.from + (this.displayMode ? 2 : 1) },
        });
        view.focus();
      });
    }

    return el;
  }

  ignoreEvent(): boolean {
    return true;
  }
}

export class MermaidWidget extends WidgetType {
  constructor(
    private readonly source: string,
    private readonly from: number,
    private readonly mode: EditorMode
  ) {
    super();
  }

  eq(other: MermaidWidget): boolean {
    return (
      this.source === other.source &&
      this.from === other.from &&
      this.mode === other.mode
    );
  }

  toDOM(view: EditorView): HTMLElement {
    const container = document.createElement('div');
    container.className = 'hm-mermaid-container';

    const status = document.createElement('div');
    status.className = 'hm-mermaid-loading';
    status.textContent = 'Rendering Mermaid diagram...';
    container.appendChild(status);

    const renderId = `hm-mermaid-${++mermaidCounter}`;
    ensureMermaidInitialized();

    void mermaid
      .render(renderId, this.source)
      .then(({ svg }) => {
        container.innerHTML = svg;
      })
      .catch((err) => {
        const pre = document.createElement('pre');
        pre.className = 'hm-mermaid-error';
        pre.textContent = `Mermaid syntax error: ${
          err instanceof Error ? err.message : String(err)
        }\n\n${this.source}`;
        container.replaceChildren(pre);
      });

    if (this.mode === 'live') {
      container.title = 'Click to edit Mermaid diagram source';
      container.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        view.dispatch({
          selection: { anchor: this.from + 10 },
        });
        view.focus();
      });
    }

    return container;
  }

  ignoreEvent(): boolean {
    return true;
  }
}
