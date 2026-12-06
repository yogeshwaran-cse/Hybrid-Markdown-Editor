import { EditorSelection } from '@codemirror/state';
import { EditorView } from '@codemirror/view';

/**
 * Toggles an inline symmetric delimiter (e.g., `**`, `*`, `~~`, `` ` ``) around the selection or word.
 */
export function toggleInlineWrap(view: EditorView, marker: string): boolean {
  const { state } = view;
  const changes: Array<{ from: number; to: number; insert: string }> = [];
  const ranges: Array<{ anchor: number; head: number }> = [];

  for (const range of state.selection.ranges) {
    let from = range.from;
    let to = range.to;

    if (from === to) {
      const word = state.wordAt(from);
      if (word) {
        from = word.from;
        to = word.to;
      }
    }

    const mLen = marker.length;
    const before =
      from >= mLen ? state.doc.sliceString(from - mLen, from) : '';
    const after =
      to + mLen <= state.doc.length ? state.doc.sliceString(to, to + mLen) : '';
    const selectedText = state.doc.sliceString(from, to);

    if (before === marker && after === marker) {
      changes.push({ from: from - mLen, to: from, insert: '' });
      changes.push({ from: to, to: to + mLen, insert: '' });
      ranges.push({ anchor: from - mLen, head: to - mLen });
    } else if (
      selectedText.length >= mLen * 2 &&
      selectedText.startsWith(marker) &&
      selectedText.endsWith(marker)
    ) {
      const inner = selectedText.slice(mLen, -mLen);
      changes.push({ from, to, insert: inner });
      ranges.push({ anchor: from, head: from + inner.length });
    } else {
      changes.push({ from, to, insert: `${marker}${selectedText}${marker}` });
      if (from === to) {
        ranges.push({ anchor: from + mLen, head: from + mLen });
      } else {
        ranges.push({ anchor: from + mLen, head: to + mLen });
      }
    }
  }

  view.dispatch({
    changes,
    selection: EditorSelection.create(
      ranges.map((r) => EditorSelection.range(r.anchor, r.head))
    ),
  });
  view.focus();
  return true;
}

/**
 * Wraps the current selection in a Markdown link `[text](url)` and selects the URL placeholder.
 */
export function insertMarkdownLink(view: EditorView): boolean {
  const range = view.state.selection.main;
  const selected = view.state.doc.sliceString(range.from, range.to);
  const label = selected || 'link text';
  const urlPlaceholder = 'https://';
  const inserted = `[${label}](${urlPlaceholder})`;
  const urlStart = range.from + label.length + 3;
  const urlEnd = urlStart + urlPlaceholder.length;

  view.dispatch({
    changes: { from: range.from, to: range.to, insert: inserted },
    selection: { anchor: urlStart, head: urlEnd },
  });
  view.focus();
  return true;
}

/**
 * Cycles or sets an ATX heading prefix (`# `, `## `, `### `, etc.) on the current line.
 */
export function cycleLineHeading(view: EditorView): boolean {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const match = /^(#{1,6})\s+/.exec(line.text);
  let insert = '# ';
  let replaceTo = line.from;

  if (match) {
    const level = match[1].length;
    replaceTo = line.from + match[0].length;
    insert = level >= 4 ? '' : `${'#'.repeat(level + 1)} `;
  }

  view.dispatch({
    changes: { from: line.from, to: replaceTo, insert },
    selection: { anchor: line.from + insert.length + Math.max(0, line.text.length - (replaceTo - line.from)) },
  });
  view.focus();
  return true;
}

/**
 * Toggles a line prefix such as `> `, `- `, `1. `, or `- [ ] ` on the selected lines.
 */
export function toggleLinePrefix(view: EditorView, prefix: string): boolean {
  const { state } = view;
  const seenLines = new Set<number>();
  const changes: Array<{ from: number; to: number; insert: string }> = [];

  for (const range of state.selection.ranges) {
    const startLine = state.doc.lineAt(range.from).number;
    const endLine = state.doc.lineAt(range.to).number;
    for (let ln = startLine; ln <= endLine; ln++) {
      if (seenLines.has(ln)) {
        continue;
      }
      seenLines.add(ln);
      const line = state.doc.line(ln);
      if (line.text.startsWith(prefix)) {
        changes.push({ from: line.from, to: line.from + prefix.length, insert: '' });
      } else {
        changes.push({ from: line.from, to: line.from, insert: prefix });
      }
    }
  }

  view.dispatch({ changes });
  view.focus();
  return true;
}

/**
 * Inserts a fenced code block around the selection or at the cursor.
 */
export function insertCodeBlock(view: EditorView): boolean {
  const range = view.state.selection.main;
  const selected = view.state.doc.sliceString(range.from, range.to);
  const block = selected
    ? `\`\`\`\n${selected}\n\`\`\``
    : '```typescript\n\n```';
  const cursorOffset = selected ? range.from + 3 : range.from + '```typescript\n'.length;

  view.dispatch({
    changes: { from: range.from, to: range.to, insert: block },
    selection: { anchor: cursorOffset },
  });
  view.focus();
  return true;
}

/**
 * Inserts a 2-column starter GFM table at the cursor.
 */
export function insertTableTemplate(view: EditorView): boolean {
  const range = view.state.selection.main;
  const line = view.state.doc.lineAt(range.from);
  const prefix = line.text.trim().length > 0 ? '\n\n' : '';
  const template = `${prefix}| Column 1 | Column 2 |\n| :--- | :--- |\n| Value 1 | Value 2 |\n`;

  view.dispatch({
    changes: { from: range.to, to: range.to, insert: template },
    selection: { anchor: range.to + prefix.length + 2 },
  });
  view.focus();
  return true;
}
