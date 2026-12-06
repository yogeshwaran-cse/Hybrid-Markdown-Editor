import { ensureSyntaxTree, syntaxTree } from '@codemirror/language';
import {
  Annotation,
  EditorState,
  Extension,
  Range,
  StateEffect,
  StateField,
} from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, hoverTooltip } from '@codemirror/view';
import { SyntaxNodeRef } from '@lezer/common';
import { EditorConfig, EditorMode, ResourceBridge } from './types';
import {
  BulletWidget,
  CheckboxWidget,
  CodeFooterWidget,
  CodeHeaderWidget,
  HorizontalRuleWidget,
  ImageWidget,
  LinkActionWidget,
  MathWidget,
  MermaidWidget,
  TableWidget,
} from './widgets';

export const ExternalSyncAnnotation = Annotation.define<boolean>();

export const setEditorModeEffect = StateEffect.define<EditorMode>();
export const setEditorConfigEffect = StateEffect.define<EditorConfig>();
export const setEditorFocusEffect = StateEffect.define<boolean>();

export const editorFocusedField = StateField.define<boolean>({
  create: () => true,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setEditorFocusEffect)) {
        return effect.value;
      }
    }
    return value;
  },
});

export const editorModeField = StateField.define<EditorMode>({
  create: () => 'live',
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setEditorModeEffect)) {
        return effect.value;
      }
    }
    return value;
  },
});

export const editorConfigField = StateField.define<EditorConfig>({
  create: () => ({
    defaultMode: 'live',
    maxWidth: 860,
    showToolbar: true,
    enableMath: true,
    enableMermaid: true,
  }),
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setEditorConfigEffect)) {
        return effect.value;
      }
    }
    return value;
  },
});

interface Span {
  from: number;
  to: number;
}

function overlapsAny(spans: Span[], from: number, to: number): boolean {
  for (const s of spans) {
    if (s.from < to && from < s.to) {
      return true;
    }
  }
  return false;
}

function insideAny(spans: Span[], pos: number): boolean {
  for (const s of spans) {
    if (s.from < pos && pos < s.to) {
      return true;
    }
  }
  return false;
}

function isRangeActive(state: EditorState, mode: EditorMode, from: number, to: number): boolean {
  if (mode === 'preview' || !state.field(editorFocusedField)) {
    return false;
  }
  return state.selection.ranges.some((range) => range.from <= to && range.to >= from);
}

function isLineActive(state: EditorState, mode: EditorMode, from: number, to: number): boolean {
  if (mode === 'preview' || !state.field(editorFocusedField)) {
    return false;
  }
  const startLine = state.doc.lineAt(from);
  const endLine = state.doc.lineAt(to);
  return state.selection.ranges.some(
    (range) => range.from <= endLine.to && range.to >= startLine.from
  );
}

function buildLivePreviewDecorations(
  state: EditorState,
  bridge: ResourceBridge
): DecorationSet {
  const mode = state.field(editorModeField);
  const config = state.field(editorConfigField);
  const doc = state.doc;
  const tree = ensureSyntaxTree(state, Math.min(doc.length, 200_000), 50) ?? syntaxTree(state);

  const decos: Range<Decoration>[] = [];
  const replacedSpans: Span[] = [];
  const forbiddenMathSpans: Span[] = [];
  const blockquoteLineDepths = new Map<number, number>();
  const kbdCandidates: Array<{ open: Span; close: Span }> = [];
  const htmlTagStack: Array<{ tag: string; from: number; to: number; line: number }> = [];

  const addReplace = (from: number, to: number, deco: Decoration): boolean => {
    if (from > to || overlapsAny(replacedSpans, from, to)) {
      return false;
    }
    replacedSpans.push({ from, to });
    decos.push(deco.range(from, to));
    return true;
  };

  let blockquoteDepth = 0;
  let bulletListDepth = 0;

  tree.iterate({
    enter(nodeRef: SyntaxNodeRef) {
      const { name, from, to } = nodeRef;

      // Track Blockquote nesting depth and record line decorations.
      if (name === 'Blockquote') {
        blockquoteDepth++;
        const startLineNum = doc.lineAt(from).number;
        const endLineNum = doc.lineAt(to).number;
        for (let ln = startLineNum; ln <= endLineNum; ln++) {
          const line = doc.line(ln);
          const prev = blockquoteLineDepths.get(line.from) ?? 0;
          if (blockquoteDepth > prev) {
            blockquoteLineDepths.set(line.from, blockquoteDepth);
          }
        }
        return;
      }

      if (name === 'BulletList') {
        bulletListDepth++;
        return;
      }

      // Headings (ATX & Setext)
      if (name.startsWith('ATXHeading')) {
        const level = Number(name.slice('ATXHeading'.length)) || 1;
        const line = doc.lineAt(from);
        decos.push(Decoration.line({ class: `cm-heading-line cm-heading-${level}` }).range(line.from));
        const markNode = nodeRef.node.getChild('HeaderMark');
        if (markNode) {
          if (!isLineActive(state, mode, from, to)) {
            const hideTo =
              markNode.to < doc.length && doc.sliceString(markNode.to, markNode.to + 1) === ' '
                ? markNode.to + 1
                : markNode.to;
            addReplace(markNode.from, hideTo, Decoration.replace({}));
          } else {
            decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(markNode.from, markNode.to));
          }
        }
        return;
      }

      if (name === 'SetextHeading1' || name === 'SetextHeading2') {
        const level = name === 'SetextHeading1' ? 1 : 2;
        const startLine = doc.lineAt(from);
        const endLine = doc.lineAt(to);
        for (let ln = startLine.number; ln < endLine.number; ln++) {
          decos.push(
            Decoration.line({ class: `cm-heading-line cm-heading-${level}` }).range(doc.line(ln).from)
          );
        }
        const markNode = nodeRef.node.getChild('HeaderMark');
        if (markNode && !isLineActive(state, mode, from, to)) {
          const markLine = doc.lineAt(markNode.from);
          addReplace(markLine.from, markLine.to, Decoration.replace({}));
        }
        return;
      }

      // Horizontal Rule
      if (name === 'HorizontalRule') {
        const line = doc.lineAt(from);
        if (!isLineActive(state, mode, from, to)) {
          addReplace(line.from, line.to, Decoration.replace({ widget: new HorizontalRuleWidget() }));
        } else {
          decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(from, to));
        }
        return false;
      }

      // Blockquote markers
      if (name === 'QuoteMark') {
        if (!isLineActive(state, mode, from, to)) {
          const hideTo =
            to < doc.length && doc.sliceString(to, to + 1) === ' ' ? to + 1 : to;
          addReplace(from, hideTo, Decoration.replace({}));
        } else {
          decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(from, to));
        }
        return false;
      }

      // List Items & Task Checkboxes
      if (name === 'ListItem') {
        const listMark = nodeRef.node.getChild('ListMark');
        const taskNode = nodeRef.node.getChild('Task');
        const taskMarker = taskNode?.getChild('TaskMarker');

        if (listMark && taskMarker) {
          const markerText = doc.sliceString(taskMarker.from, taskMarker.to);
          const isChecked = /^\[[xX]\]$/.test(markerText);
          if (isChecked) {
            const line = doc.lineAt(from);
            decos.push(Decoration.line({ class: 'cm-task-done-line' }).range(line.from));
          }
          if (!isRangeActive(state, mode, listMark.from, taskMarker.to)) {
            addReplace(listMark.from, taskMarker.from, Decoration.replace({}));
            addReplace(
              taskMarker.from,
              taskMarker.to,
              Decoration.replace({
                widget: new CheckboxWidget(isChecked, taskMarker.from, taskMarker.to),
              })
            );
          } else {
            decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(listMark.from, taskMarker.to));
          }
        } else if (listMark) {
          const markStr = doc.sliceString(listMark.from, listMark.to);
          if (markStr === '-' || markStr === '*' || markStr === '+') {
            if (!isRangeActive(state, mode, listMark.from, listMark.to + 1)) {
              addReplace(
                listMark.from,
                listMark.to,
                Decoration.replace({ widget: new BulletWidget(Math.max(1, bulletListDepth)) })
              );
            } else {
              decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(listMark.from, listMark.to));
            }
          } else {
            decos.push(Decoration.mark({ class: 'cm-list-number' }).range(listMark.from, listMark.to));
          }
        }
        return;
      }

      // Inline Emphasis / Strong / Strikethrough
      if (name === 'StrongEmphasis') {
        decos.push(Decoration.mark({ class: 'cm-strong' }).range(from, to));
        if (!isRangeActive(state, mode, from, to)) {
          for (const mark of nodeRef.node.getChildren('EmphasisMark')) {
            addReplace(mark.from, mark.to, Decoration.replace({}));
          }
        } else {
          for (const mark of nodeRef.node.getChildren('EmphasisMark')) {
            decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(mark.from, mark.to));
          }
        }
        return;
      }

      if (name === 'Emphasis') {
        decos.push(Decoration.mark({ class: 'cm-em' }).range(from, to));
        if (!isRangeActive(state, mode, from, to)) {
          for (const mark of nodeRef.node.getChildren('EmphasisMark')) {
            addReplace(mark.from, mark.to, Decoration.replace({}));
          }
        } else {
          for (const mark of nodeRef.node.getChildren('EmphasisMark')) {
            decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(mark.from, mark.to));
          }
        }
        return;
      }

      if (name === 'Strikethrough') {
        decos.push(Decoration.mark({ class: 'cm-strikethrough' }).range(from, to));
        if (!isRangeActive(state, mode, from, to)) {
          for (const mark of nodeRef.node.getChildren('StrikethroughMark')) {
            addReplace(mark.from, mark.to, Decoration.replace({}));
          }
        } else {
          for (const mark of nodeRef.node.getChildren('StrikethroughMark')) {
            decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(mark.from, mark.to));
          }
        }
        return;
      }

      // Inline Code
      if (name === 'InlineCode') {
        forbiddenMathSpans.push({ from, to });
        decos.push(Decoration.mark({ class: 'cm-inline-code' }).range(from, to));
        if (!isRangeActive(state, mode, from, to)) {
          for (const mark of nodeRef.node.getChildren('CodeMark')) {
            addReplace(mark.from, mark.to, Decoration.replace({}));
          }
        } else {
          for (const mark of nodeRef.node.getChildren('CodeMark')) {
            decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(mark.from, mark.to));
          }
        }
        return false;
      }

      // Escaped Characters (\*, \`)
      if (name === 'Escape') {
        forbiddenMathSpans.push({ from, to });
        if (!isRangeActive(state, mode, from, to)) {
          addReplace(from, from + 1, Decoration.replace({}));
        } else {
          decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(from, from + 1));
        }
        return false;
      }

      // Inline HTML tags (e.g. <kbd>Ctrl</kbd>)
      if (name === 'HTMLTag') {
        forbiddenMathSpans.push({ from, to });
        const rawTag = doc.sliceString(from, to).trim().toLowerCase();
        const lineNum = doc.lineAt(from).number;
        if (rawTag === '<kbd>') {
          htmlTagStack.push({ tag: 'kbd', from, to, line: lineNum });
        } else if (rawTag === '</kbd>') {
          for (let i = htmlTagStack.length - 1; i >= 0; i--) {
            if (htmlTagStack[i].tag === 'kbd' && htmlTagStack[i].line === lineNum) {
              const open = htmlTagStack.splice(i, 1)[0];
              kbdCandidates.push({
                open: { from: open.from, to: open.to },
                close: { from, to },
              });
              break;
            }
          }
        }
        return false;
      }

      // Images ![alt](src)
      if (name === 'Image') {
        forbiddenMathSpans.push({ from, to });
        const urlNode = nodeRef.node.getChild('URL');
        const marks = nodeRef.node.getChildren('LinkMark');
        const src = urlNode ? doc.sliceString(urlNode.from, urlNode.to) : '';
        let alt = '';
        if (marks.length >= 2) {
          alt = doc.sliceString(marks[0].to, marks[1].from);
        }

        if (!isRangeActive(state, mode, from, to) && src) {
          addReplace(
            from,
            to,
            Decoration.replace({
              widget: new ImageWidget(src, alt, from, bridge, mode),
            })
          );
        } else {
          decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(from, to));
        }
        return false;
      }

      // Markdown Links [label](url "title")
      if (name === 'Link') {
        forbiddenMathSpans.push({ from, to });
        const urlNode = nodeRef.node.getChild('URL');
        const marks = nodeRef.node.getChildren('LinkMark');
        const url = urlNode ? doc.sliceString(urlNode.from, urlNode.to) : '';

        if (marks.length >= 3) {
          const openBracket = marks[0];
          const closeBracket = marks[1];
          const closeParen = marks[marks.length - 1];

          if (!isRangeActive(state, mode, from, to)) {
            addReplace(openBracket.from, openBracket.to, Decoration.replace({}));
            addReplace(closeBracket.from, closeParen.to, Decoration.replace({}));
            if (openBracket.to < closeBracket.from) {
              decos.push(
                Decoration.mark({
                  class: 'cm-link',
                  attributes: {
                    'data-hm-url': url,
                    title:
                      mode === 'preview'
                        ? `Click to open ${url}`
                        : `Ctrl+Click to open ${url}`,
                  },
                }).range(openBracket.to, closeBracket.from)
              );
            }
            if (mode === 'live' && url && !insideAny(replacedSpans, closeParen.to)) {
              decos.push(
                Decoration.widget({
                  widget: new LinkActionWidget(url, bridge),
                  side: 1,
                }).range(closeParen.to)
              );
            }
          } else {
            for (const m of marks) {
              decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(m.from, m.to));
            }
            if (urlNode) {
              decos.push(
                Decoration.mark({
                  class: 'cm-link-url',
                  attributes: { 'data-hm-url': url },
                }).range(urlNode.from, urlNode.to)
              );
            }
          }
        }
        return;
      }

      // Angle-bracket Autolinks <https://...>
      if (name === 'Autolink') {
        forbiddenMathSpans.push({ from, to });
        const urlNode = nodeRef.node.getChild('URL');
        const marks = nodeRef.node.getChildren('LinkMark');
        const url = urlNode ? doc.sliceString(urlNode.from, urlNode.to) : '';

        if (!isRangeActive(state, mode, from, to)) {
          for (const m of marks) {
            addReplace(m.from, m.to, Decoration.replace({}));
          }
          if (urlNode) {
            decos.push(
              Decoration.mark({
                class: 'cm-link',
                attributes: {
                  'data-hm-url': url,
                  title: mode === 'preview' ? `Click to open ${url}` : `Ctrl+Click to open ${url}`,
                },
              }).range(urlNode.from, urlNode.to)
            );
          }
          if (mode === 'live' && url) {
            decos.push(
              Decoration.widget({
                widget: new LinkActionWidget(url, bridge),
                side: 1,
              }).range(to)
            );
          }
        } else {
          for (const m of marks) {
            decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(m.from, m.to));
          }
        }
        return false;
      }

      // Bare URLs (not inside Link or Autolink)
      if (name === 'URL') {
        const parentName = nodeRef.node.parent?.name;
        if (parentName !== 'Link' && parentName !== 'Autolink' && parentName !== 'Image') {
          forbiddenMathSpans.push({ from, to });
          const url = doc.sliceString(from, to);
          decos.push(
            Decoration.mark({
              class: 'cm-link',
              attributes: {
                'data-hm-url': url,
                title: mode === 'preview' ? `Click to open ${url}` : `Ctrl+Click to open ${url}`,
              },
            }).range(from, to)
          );
          if (mode === 'live' && !isRangeActive(state, mode, from, to)) {
            decos.push(
              Decoration.widget({
                widget: new LinkActionWidget(url, bridge),
                side: 1,
              }).range(to)
            );
          }
        }
        return false;
      }

      // GFM Tables
      if (name === 'Table') {
        forbiddenMathSpans.push({ from, to });
        const startLine = doc.lineAt(from);
        const endLine = doc.lineAt(to);

        if (
          !isRangeActive(state, mode, from, to) &&
          from === startLine.from &&
          to === endLine.to
        ) {
          const rawTable = doc.sliceString(from, to);
          addReplace(
            from,
            to,
            Decoration.replace({
              widget: new TableWidget(rawTable, from, bridge, mode),
              block: true,
            })
          );
          return false;
        }

        for (let ln = startLine.number; ln <= endLine.number; ln++) {
          decos.push(Decoration.line({ class: 'cm-table-source-line' }).range(doc.line(ln).from));
        }
        return false;
      }

      // Fenced Code Blocks (including Mermaid)
      if (name === 'FencedCode') {
        forbiddenMathSpans.push({ from, to });
        const startLine = doc.lineAt(from);
        const endLine = doc.lineAt(to);
        const infoNode = nodeRef.node.getChild('CodeInfo');
        const lang = infoNode ? doc.sliceString(infoNode.from, infoNode.to).trim() : '';
        const codeMarks = nodeRef.node.getChildren('CodeMark');
        const hasClosingFence = codeMarks.length >= 2;
        const bodyStart = Math.min(startLine.to + 1, endLine.to);
        const bodyEnd = hasClosingFence ? Math.max(bodyStart, endLine.from - 1) : endLine.to;
        const codeBody = bodyEnd >= bodyStart ? doc.sliceString(bodyStart, bodyEnd) : '';

        const active = isRangeActive(state, mode, from, to);

        if (
          config.enableMermaid &&
          lang.toLowerCase() === 'mermaid' &&
          !active &&
          from === startLine.from &&
          to === endLine.to &&
          codeBody.trim().length > 0
        ) {
          addReplace(
            from,
            to,
            Decoration.replace({
              widget: new MermaidWidget(codeBody, from, mode),
              block: true,
            })
          );
          return false;
        }

        for (let ln = startLine.number; ln <= endLine.number; ln++) {
          const line = doc.line(ln);
          const classes = ['cm-codeblock-line'];
          if (ln === startLine.number) {
            classes.push('cm-codeblock-begin');
          }
          if (ln === endLine.number) {
            classes.push('cm-codeblock-end');
          }
          decos.push(Decoration.line({ class: classes.join(' ') }).range(line.from));
        }

        if (!active && from === startLine.from) {
          addReplace(
            startLine.from,
            startLine.to,
            Decoration.replace({
              widget: new CodeHeaderWidget(lang, codeBody, startLine.from, mode),
            })
          );
          if (hasClosingFence && endLine.number > startLine.number) {
            addReplace(
              endLine.from,
              endLine.to,
              Decoration.replace({
                widget: new CodeFooterWidget(),
              })
            );
          }
        } else {
          for (const mark of codeMarks) {
            decos.push(Decoration.mark({ class: 'cm-syntax-marker' }).range(mark.from, mark.to));
          }
          if (infoNode) {
            decos.push(Decoration.mark({ class: 'cm-code-info' }).range(infoNode.from, infoNode.to));
          }
        }

        return false;
      }
    },
    leave(nodeRef: SyntaxNodeRef) {
      if (nodeRef.name === 'Blockquote') {
        blockquoteDepth = Math.max(0, blockquoteDepth - 1);
      } else if (nodeRef.name === 'BulletList') {
        bulletListDepth = Math.max(0, bulletListDepth - 1);
      }
    },
  });

  // Apply collected blockquote line decorations.
  for (const [lineFrom, depth] of blockquoteLineDepths) {
    decos.push(
      Decoration.line({
        class: `cm-blockquote cm-blockquote-d${Math.min(depth, 3)}`,
      }).range(lineFrom)
    );
  }

  // Apply <kbd>...</kbd> inline pill styling.
  for (const kbd of kbdCandidates) {
    if (
      !overlapsAny(replacedSpans, kbd.open.from, kbd.close.to) &&
      !isRangeActive(state, mode, kbd.open.from, kbd.close.to)
    ) {
      const okOpen = addReplace(kbd.open.from, kbd.open.to, Decoration.replace({}));
      const okClose = addReplace(kbd.close.from, kbd.close.to, Decoration.replace({}));
      if (okOpen && okClose && kbd.open.to < kbd.close.from) {
        decos.push(Decoration.mark({ class: 'cm-kbd' }).range(kbd.open.to, kbd.close.from));
      }
    }
  }

  // Optional KaTeX Math rendering ($...$ and $$...$$).
  if (config.enableMath) {
    const mathForbidden = [...forbiddenMathSpans, ...replacedSpans];

    // 1. Block math ($$ ... $$)
    let blockStartLine: number | null = null;
    for (let ln = 1; ln <= doc.lines; ln++) {
      const line = doc.line(ln);
      if (overlapsAny(mathForbidden, line.from, line.to)) {
        blockStartLine = null;
        continue;
      }
      const trimmed = line.text.trim();

      // Single-line $$ expr $$
      if (blockStartLine === null && trimmed.startsWith('$$') && trimmed.endsWith('$$') && trimmed.length > 4) {
        const latex = trimmed.slice(2, -2).trim();
        if (latex && !isRangeActive(state, mode, line.from, line.to)) {
          if (
            addReplace(
              line.from,
              line.to,
              Decoration.replace({
                widget: new MathWidget(latex, true, line.from, mode),
                block: true,
              })
            )
          ) {
            mathForbidden.push({ from: line.from, to: line.to });
          }
        }
        continue;
      }

      if (trimmed === '$$') {
        if (blockStartLine === null) {
          blockStartLine = ln;
        } else {
          const openLine = doc.line(blockStartLine);
          const closeLine = line;
          const latex = doc
            .sliceString(openLine.to + 1, Math.max(openLine.to + 1, closeLine.from - 1))
            .trim();
          if (
            latex &&
            !overlapsAny(mathForbidden, openLine.from, closeLine.to) &&
            !isRangeActive(state, mode, openLine.from, closeLine.to)
          ) {
            if (
              addReplace(
                openLine.from,
                closeLine.to,
                Decoration.replace({
                  widget: new MathWidget(latex, true, openLine.from, mode),
                  block: true,
                })
              )
            ) {
              mathForbidden.push({ from: openLine.from, to: closeLine.to });
            }
          }
          blockStartLine = null;
        }
      }
    }

    // 2. Inline math ($...$)
    const inlineMathRegex = /(^|[^\\$])\$([^$\s\n](?:[^$\n]*?[^$\s\n])?)\$(?!\d)/g;
    for (let ln = 1; ln <= doc.lines; ln++) {
      const line = doc.line(ln);
      if (!line.text.includes('$')) {
        continue;
      }
      inlineMathRegex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = inlineMathRegex.exec(line.text)) !== null) {
        const prefixLen = match[1].length;
        const from = line.from + match.index + prefixLen;
        const to = from + match[2].length + 2;
        if (overlapsAny(mathForbidden, from, to)) {
          continue;
        }
        if (!isRangeActive(state, mode, from, to)) {
          addReplace(
            from,
            to,
            Decoration.replace({
              widget: new MathWidget(match[2], false, from, mode),
            })
          );
        }
      }
    }
  }

  return Decoration.set(decos, true);
}

export function createLivePreviewExtension(bridge: ResourceBridge): Extension {
  const livePreviewField = StateField.define<DecorationSet>({
    create(state) {
      return buildLivePreviewDecorations(state, bridge);
    },
    update(decorations, tr) {
      const modeChanged = tr.effects.some(
        (e) =>
          e.is(setEditorModeEffect) ||
          e.is(setEditorConfigEffect) ||
          e.is(setEditorFocusEffect)
      );
      const treeChanged = syntaxTree(tr.state) !== syntaxTree(tr.startState);
      if (tr.docChanged || tr.selection || modeChanged || treeChanged) {
        return buildLivePreviewDecorations(tr.state, bridge);
      }
      return decorations;
    },
    provide: (field) => EditorView.decorations.from(field),
  });

  const linkInteractionHandler = EditorView.domEventHandlers({
    mousedown(event, view) {
      const target = event.target as HTMLElement | null;
      const linkEl = target?.closest('[data-hm-url]') as HTMLElement | null;
      if (!linkEl) {
        return false;
      }
      const mode = view.state.field(editorModeField);
      if (mode === 'preview' || event.ctrlKey || event.metaKey) {
        event.preventDefault();
        return true;
      }
      return false;
    },
    click(event, view) {
      const target = event.target as HTMLElement | null;
      const linkEl = target?.closest('[data-hm-url]') as HTMLElement | null;
      if (!linkEl) {
        return false;
      }
      const url = linkEl.getAttribute('data-hm-url');
      if (!url) {
        return false;
      }
      const mode = view.state.field(editorModeField);
      if (mode === 'preview' || event.ctrlKey || event.metaKey) {
        event.preventDefault();
        bridge.openLink(url);
        return true;
      }
      return false;
    },
  });

  const focusTrackingPlugin = EditorView.updateListener.of((update) => {
    if (update.focusChanged) {
      const nextFocused = update.view.hasFocus;
      if (update.view.state.field(editorFocusedField) !== nextFocused) {
        queueMicrotask(() => {
          if (update.view.state.field(editorFocusedField) !== update.view.hasFocus) {
            update.view.dispatch({
              effects: setEditorFocusEffect.of(update.view.hasFocus),
            });
          }
        });
      }
    }
  });

  const rawSyntaxHoverTooltip = hoverTooltip(
    (view, pos, side) => {
      const state = view.state;
      const mode = state.field(editorModeField);
      const tree = syntaxTree(state);
      const doc = state.doc;

      const node = tree.resolveInner(pos, side || 1);
      const lineBasedNodes = new Set(['Blockquote', 'ListItem']);
      const nodeLabels: Record<string, string> = {
        StrongEmphasis: 'Bold',
        Emphasis: 'Italic',
        Strikethrough: 'Strikethrough',
        InlineCode: 'Inline Code',
        Link: 'Link',
        Autolink: 'Autolink',
        URL: 'URL',
        Image: 'Image',
        Escape: 'Escaped Character',
        HTMLTag: 'HTML Tag',
        TaskMarker: 'Task Checkbox',
        Task: 'Task Item',
        ATXHeading1: 'Heading 1',
        ATXHeading2: 'Heading 2',
        ATXHeading3: 'Heading 3',
        ATXHeading4: 'Heading 4',
        ATXHeading5: 'Heading 5',
        ATXHeading6: 'Heading 6',
        SetextHeading1: 'Heading 1',
        SetextHeading2: 'Heading 2',
        HorizontalRule: 'Horizontal Rule',
        FencedCode: 'Code Block',
        Table: 'GFM Table',
        Blockquote: 'Blockquote',
        ListItem: 'List Item',
      };

      let cur: typeof node | null = node;
      let matched: { label: string; from: number; to: number } | null = null;

      while (cur) {
        const label = nodeLabels[cur.name];
        if (label) {
          if (lineBasedNodes.has(cur.name)) {
            const line = doc.lineAt(pos);
            matched = { label, from: line.from, to: line.to };
          } else {
            matched = { label, from: cur.from, to: cur.to };
          }
          break;
        }
        cur = cur.parent;
      }

      if (!matched) {
        return null;
      }

      // Skip tooltip if this exact range is already revealed by the active cursor.
      if (mode === 'live' && isRangeActive(state, mode, matched.from, matched.to)) {
        return null;
      }

      let rawSource = doc.sliceString(matched.from, matched.to);
      const sourceLines = rawSource.split('\n');
      if (sourceLines.length > 8) {
        rawSource = `${sourceLines.slice(0, 8).join('\n')}\n... (${sourceLines.length - 8} more lines)`;
      }

      const targetFrom = matched.from;
      const targetTo = matched.to;

      return {
        pos: matched.from,
        end: matched.to,
        above: true,
        create() {
          const outer = document.createElement('div');
          outer.className = 'hm-hover-tooltip-outer';

          const card = document.createElement('div');
          card.className = 'hm-hover-tooltip';

          const head = document.createElement('div');
          head.className = 'hm-hover-tooltip-head';

          const kind = document.createElement('span');
          kind.className = 'hm-hover-tooltip-kind';
          kind.textContent = matched!.label;

          const hint = document.createElement('span');
          hint.textContent = mode === 'live' ? 'Click to edit' : 'Raw Markdown';

          head.appendChild(kind);
          head.appendChild(hint);

          const code = document.createElement('pre');
          code.className = 'hm-hover-tooltip-code';
          code.textContent = rawSource;

          card.appendChild(head);
          card.appendChild(code);

          if (mode === 'live') {
            card.addEventListener('mousedown', (e) => {
              e.preventDefault();
              e.stopPropagation();
            });
            card.addEventListener('click', (e) => {
              e.preventDefault();
              e.stopPropagation();
              const anchor = Math.min(targetFrom + 1, targetTo);
              view.dispatch({ selection: { anchor } });
              view.focus();
            });
          }

          outer.appendChild(card);
          return { dom: outer };
        },
      };
    },
    { hoverTime: 150 }
  );

  return [
    editorModeField,
    editorConfigField,
    editorFocusedField,
    livePreviewField,
    linkInteractionHandler,
    focusTrackingPlugin,
    rawSyntaxHoverTooltip,
  ];
}
