import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands';
import { markdown, markdownKeymap, markdownLanguage } from '@codemirror/lang-markdown';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { search, searchKeymap } from '@codemirror/search';
import { Compartment, EditorState } from '@codemirror/state';
import { drawSelection, dropCursor, EditorView, keymap } from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { GFM } from '@lezer/markdown';
import 'katex/dist/katex.min.css';
import { computeMinimalTextChange } from '../src/textSync';
import {
  cycleLineHeading,
  insertCodeBlock,
  insertMarkdownLink,
  insertTableTemplate,
  toggleInlineWrap,
  toggleLinePrefix,
} from './formatting';
import {
  createLivePreviewExtension,
  editorConfigField,
  editorModeField,
  ExternalSyncAnnotation,
  setEditorConfigEffect,
  setEditorFocusEffect,
  setEditorModeEffect,
} from './livePreviewPlugin';
import './styles.css';
import { EditorConfig, EditorMode, HostToWebviewMessage, ResourceBridge } from './types';

interface VsCodeApi {
  postMessage: (msg: unknown) => void;
  getState: () => unknown;
  setState: (state: unknown) => void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscode: VsCodeApi =
  typeof acquireVsCodeApi === 'function'
    ? acquireVsCodeApi()
    : {
        postMessage: () => {},
        getState: () => undefined,
        setState: () => {},
      };

const codeHighlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.operatorKeyword], color: 'var(--hm-hl-keyword)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--hm-hl-string)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: 'var(--hm-hl-number)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--hm-hl-comment)', fontStyle: 'italic' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--hm-hl-function)' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--hm-hl-type)' },
  { tag: [tags.propertyName, tags.attributeName, tags.variableName], color: 'var(--hm-hl-property)' },
  { tag: [tags.operator, tags.punctuation], color: 'var(--hm-hl-operator)' },
]);

const editableCompartment = new Compartment();

let currentDocDirUri: string | undefined;
let currentMode: EditorMode = 'live';
let currentConfig: EditorConfig = {
  defaultMode: 'live',
  maxWidth: 860,
  showToolbar: true,
  enableMath: true,
  enableMermaid: true,
};

let nextResourceReqId = 1;
const pendingResourceCallbacks = new Map<number, (uri: string) => void>();
const resolvedResourceCache = new Map<string, string>();

const resourceBridge: ResourceBridge = {
  resolveImageSrc(rawSrc: string, onResolved: (uri: string) => void): string | null {
    const trimmed = rawSrc.trim();
    if (!trimmed) {
      return null;
    }
    if (/^(https?:|data:|vscode-webview-resource:)/i.test(trimmed)) {
      return trimmed;
    }

    const cached = resolvedResourceCache.get(trimmed);
    if (cached) {
      return cached;
    }

    const requestId = nextResourceReqId++;
    pendingResourceCallbacks.set(requestId, (uri) => {
      resolvedResourceCache.set(trimmed, uri);
      onResolved(uri);
    });
    vscode.postMessage({ type: 'resolveResource', requestId, src: trimmed });

    if (currentDocDirUri && !trimmed.startsWith('/')) {
      try {
        return new URL(trimmed, currentDocDirUri).toString();
      } catch {
        return null;
      }
    }
    return null;
  },
  openLink(url: string): void {
    vscode.postMessage({ type: 'openExternal', url });
  },
};

const toolbarEl = document.getElementById('toolbar')!;
const editorHostEl = document.getElementById('editor')!;

let editSyncTimer: ReturnType<typeof setTimeout> | null = null;
let hasUnsentChanges = false;
let view!: EditorView;

function flushPendingEdit(): void {
  if (editSyncTimer !== null) {
    clearTimeout(editSyncTimer);
    editSyncTimer = null;
  }
  if (hasUnsentChanges && view) {
    hasUnsentChanges = false;
    vscode.postMessage({ type: 'edit', text: view.state.doc.toString() });
  }
}

function scheduleEditSync(): void {
  hasUnsentChanges = true;
  if (editSyncTimer !== null) {
    clearTimeout(editSyncTimer);
  }
  editSyncTimer = setTimeout(() => {
    editSyncTimer = null;
    if (hasUnsentChanges && view) {
      hasUnsentChanges = false;
      vscode.postMessage({ type: 'edit', text: view.state.doc.toString() });
    }
  }, 120);
}

function applyMode(nextMode: EditorMode): void {
  currentMode = nextMode;
  editorHostEl.classList.toggle('hm-mode-preview', nextMode === 'preview');
  editorHostEl.classList.toggle('hm-mode-live', nextMode === 'live');
  view.dispatch({
    effects: [
      setEditorModeEffect.of(nextMode),
      editableCompartment.reconfigure(EditorView.editable.of(nextMode === 'live')),
    ],
  });
  updateToolbarUI();
}

function applyConfig(config: EditorConfig): void {
  currentConfig = config;
  if (config.maxWidth > 0) {
    editorHostEl.classList.remove('hm-full-width');
    document.documentElement.style.setProperty('--hm-max-width', `${config.maxWidth}px`);
  } else {
    editorHostEl.classList.add('hm-full-width');
  }
  toolbarEl.classList.toggle('hm-toolbar-hidden', !config.showToolbar);
  if (floatingSettingsBtn) {
    floatingSettingsBtn.hidden = config.showToolbar;
  }
  syncSettingsPopover(config);
  view.dispatch({
    effects: setEditorConfigEffect.of(config),
  });
}

function computeWordCount(text: string): { words: number; lines: number } {
  const trimmed = text.trim();
  const words = trimmed ? trimmed.split(/\s+/).length : 0;
  const lines = text ? text.split('\n').length : 1;
  return { words, lines };
}

interface ToolbarRefs {
  formatButtons: HTMLButtonElement[];
  liveBtn: HTMLButtonElement;
  previewBtn: HTMLButtonElement;
  sourceBtn: HTMLButtonElement;
  settingsBtn: HTMLButtonElement;
  readOnlyHint: HTMLButtonElement;
  statsEl: HTMLSpanElement;
}

interface SettingsRefs {
  popover: HTMLDivElement;
  defaultModeSelect: HTMLSelectElement;
  maxWidthInput: HTMLInputElement;
  showToolbarInput: HTMLInputElement;
  enableMathInput: HTMLInputElement;
  enableMermaidInput: HTMLInputElement;
}

let toolbarRefs!: ToolbarRefs;
let settingsRefs!: SettingsRefs;
let floatingSettingsBtn: HTMLButtonElement | null = null;

function syncSettingsPopover(config: EditorConfig): void {
  if (!settingsRefs) {
    return;
  }
  settingsRefs.defaultModeSelect.value = config.defaultMode;
  settingsRefs.maxWidthInput.value = String(config.maxWidth);
  settingsRefs.showToolbarInput.checked = config.showToolbar;
  settingsRefs.enableMathInput.checked = config.enableMath;
  settingsRefs.enableMermaidInput.checked = config.enableMermaid;
}

function toggleSettingsPopover(forceOpen?: boolean): void {
  if (!settingsRefs) {
    return;
  }
  const shouldOpen =
    typeof forceOpen === 'boolean' ? forceOpen : settingsRefs.popover.hidden;
  settingsRefs.popover.hidden = !shouldOpen;
  toolbarRefs?.settingsBtn.classList.toggle('is-active', shouldOpen);
  if (shouldOpen) {
    syncSettingsPopover(currentConfig);
  }
}

function buildSettingsPopover(): void {
  const popover = document.createElement('div');
  popover.className = 'hm-settings-popover';
  popover.hidden = true;
  popover.setAttribute('role', 'dialog');
  popover.setAttribute('aria-label', 'Hybrid Markdown Settings');

  const header = document.createElement('div');
  header.className = 'hm-settings-header';
  header.innerHTML = '<span>Editor Settings</span><span class="hm-settings-subtitle">Auto-saved to VS Code</span>';
  popover.appendChild(header);

  const createRow = (labelText: string, control: HTMLElement): HTMLLabelElement => {
    const row = document.createElement('label');
    row.className = 'hm-settings-row';
    const label = document.createElement('span');
    label.className = 'hm-settings-label';
    label.textContent = labelText;
    row.appendChild(label);
    row.appendChild(control);
    return row;
  };

  const defaultModeSelect = document.createElement('select');
  defaultModeSelect.className = 'hm-settings-select';
  defaultModeSelect.innerHTML =
    '<option value="live">Live Preview</option><option value="preview">Pure Preview</option>';
  defaultModeSelect.addEventListener('change', () => {
    vscode.postMessage({
      type: 'updateConfig',
      key: 'defaultMode',
      value: defaultModeSelect.value === 'preview' ? 'preview' : 'live',
    });
  });
  popover.appendChild(createRow('Default view mode', defaultModeSelect));

  const maxWidthInput = document.createElement('input');
  maxWidthInput.type = 'number';
  maxWidthInput.min = '0';
  maxWidthInput.step = '20';
  maxWidthInput.className = 'hm-settings-number';
  maxWidthInput.title = '0 = Full width';
  maxWidthInput.addEventListener('change', () => {
    const parsed = Number(maxWidthInput.value);
    if (Number.isFinite(parsed) && parsed >= 0) {
      vscode.postMessage({
        type: 'updateConfig',
        key: 'maxWidth',
        value: Math.round(parsed),
      });
    }
  });
  popover.appendChild(createRow('Column width (px, 0=full)', maxWidthInput));

  const makeToggle = (key: 'showToolbar' | 'enableMath' | 'enableMermaid'): HTMLInputElement => {
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.className = 'hm-settings-checkbox';
    input.addEventListener('change', () => {
      vscode.postMessage({ type: 'updateConfig', key, value: input.checked });
    });
    return input;
  };

  const showToolbarInput = makeToggle('showToolbar');
  const enableMathInput = makeToggle('enableMath');
  const enableMermaidInput = makeToggle('enableMermaid');

  popover.appendChild(createRow('Show top toolbar', showToolbarInput));
  popover.appendChild(createRow('KaTeX math ($...$)', enableMathInput));
  popover.appendChild(createRow('Mermaid diagrams', enableMermaidInput));

  const actions = document.createElement('div');
  actions.className = 'hm-settings-actions';

  const setDefaultBtn = document.createElement('button');
  setDefaultBtn.type = 'button';
  setDefaultBtn.className = 'hm-settings-action-btn';
  setDefaultBtn.textContent = 'Set Default for *.md';
  setDefaultBtn.title = 'Configure VS Code editorAssociations automatically';
  setDefaultBtn.addEventListener('click', () => {
    vscode.postMessage({ type: 'setDefaultEditor' });
  });

  const openVsSettingsBtn = document.createElement('button');
  openVsSettingsBtn.type = 'button';
  openVsSettingsBtn.className = 'hm-settings-action-btn';
  openVsSettingsBtn.textContent = 'VS Code Settings...';
  openVsSettingsBtn.addEventListener('click', () => {
    toggleSettingsPopover(false);
    vscode.postMessage({ type: 'openVsCodeSettings' });
  });

  const resetBtn = document.createElement('button');
  resetBtn.type = 'button';
  resetBtn.className = 'hm-settings-action-btn';
  resetBtn.textContent = 'Reset';
  resetBtn.addEventListener('click', () => {
    vscode.postMessage({ type: 'resetConfig' });
  });

  actions.appendChild(setDefaultBtn);
  actions.appendChild(openVsSettingsBtn);
  actions.appendChild(resetBtn);
  popover.appendChild(actions);

  const appEl = document.getElementById('app')!;
  appEl.appendChild(popover);

  const floatingBtn = document.createElement('button');
  floatingBtn.type = 'button';
  floatingBtn.className = 'hm-floating-settings-btn';
  floatingBtn.textContent = '⚙';
  floatingBtn.title = 'Open Hybrid Markdown Settings';
  floatingBtn.hidden = true;
  floatingBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSettingsPopover();
  });
  appEl.appendChild(floatingBtn);
  floatingSettingsBtn = floatingBtn;

  settingsRefs = {
    popover,
    defaultModeSelect,
    maxWidthInput,
    showToolbarInput,
    enableMathInput,
    enableMermaidInput,
  };

  document.addEventListener('click', (e) => {
    if (popover.hidden) {
      return;
    }
    const target = e.target as Node | null;
    if (
      target &&
      !popover.contains(target) &&
      target !== toolbarRefs?.settingsBtn &&
      target !== floatingBtn
    ) {
      toggleSettingsPopover(false);
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !popover.hidden) {
      toggleSettingsPopover(false);
    }
  });
}

function buildToolbar(): void {
  const leftGroup = document.createElement('div');
  leftGroup.className = 'hm-toolbar-group';

  const formatSpecs: Array<{
    label: string;
    title: string;
    action: () => void;
  }> = [
    { label: 'B', title: 'Bold (Ctrl+B)', action: () => toggleInlineWrap(view, '**') },
    { label: 'I', title: 'Italic (Ctrl+I)', action: () => toggleInlineWrap(view, '*') },
    { label: 'S', title: 'Strikethrough (Ctrl+Shift+X)', action: () => toggleInlineWrap(view, '~~') },
    { label: '</>', title: 'Inline Code (Ctrl+E)', action: () => toggleInlineWrap(view, '`') },
    { label: 'H', title: 'Cycle Heading', action: () => cycleLineHeading(view) },
    { label: 'Link', title: 'Insert Link (Ctrl+K)', action: () => insertMarkdownLink(view) },
    { label: '• List', title: 'Toggle Bullet List', action: () => toggleLinePrefix(view, '- ') },
    { label: '☑ Task', title: 'Toggle Task Item', action: () => toggleLinePrefix(view, '- [ ] ') },
    { label: '❝ Quote', title: 'Toggle Blockquote', action: () => toggleLinePrefix(view, '> ') },
    { label: '{ } Code', title: 'Insert Code Block', action: () => insertCodeBlock(view) },
    { label: '▦ Table', title: 'Insert Table', action: () => insertTableTemplate(view) },
  ];

  const formatButtons: HTMLButtonElement[] = [];
  formatSpecs.forEach((spec, idx) => {
    if (idx === 4 || idx === 6 || idx === 9) {
      const sep = document.createElement('span');
      sep.className = 'hm-toolbar-sep';
      leftGroup.appendChild(sep);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hm-tool-btn';
    btn.textContent = spec.label;
    btn.title = spec.title;
    btn.addEventListener('mousedown', (e) => e.preventDefault());
    btn.addEventListener('click', () => {
      if (currentMode === 'live') {
        spec.action();
      }
    });
    formatButtons.push(btn);
    leftGroup.appendChild(btn);
  });

  const rightGroup = document.createElement('div');
  rightGroup.className = 'hm-toolbar-group';

  const statsEl = document.createElement('span');
  statsEl.className = 'hm-stats';
  statsEl.textContent = '0 words · 1 line';

  const readOnlyHint = document.createElement('button');
  readOnlyHint.type = 'button';
  readOnlyHint.className = 'hm-readonly-pill';
  readOnlyHint.textContent = 'Read-only · Switch to Live Preview';
  readOnlyHint.title = 'Pure Preview is read-only. Click to switch to editable Live Preview.';
  readOnlyHint.hidden = true;
  readOnlyHint.addEventListener('click', () => applyMode('live'));

  const modeSwitch = document.createElement('div');
  modeSwitch.className = 'hm-mode-switch';

  const liveBtn = document.createElement('button');
  liveBtn.type = 'button';
  liveBtn.className = 'hm-mode-btn is-active';
  liveBtn.textContent = 'Live Preview';
  liveBtn.title = 'Hybrid syntax reveal on cursor + rendered Markdown';
  liveBtn.addEventListener('click', () => applyMode('live'));

  const previewBtn = document.createElement('button');
  previewBtn.type = 'button';
  previewBtn.className = 'hm-mode-btn';
  previewBtn.textContent = 'Pure Preview';
  previewBtn.title = 'Read-only rendered Markdown view';
  previewBtn.addEventListener('click', () => applyMode('preview'));

  const sourceBtn = document.createElement('button');
  sourceBtn.type = 'button';
  sourceBtn.className = 'hm-mode-btn';
  sourceBtn.textContent = 'Raw Source';
  sourceBtn.title = 'Open in standard VS Code raw text editor';
  sourceBtn.addEventListener('click', () => {
    if (editSyncTimer !== null) {
      clearTimeout(editSyncTimer);
      editSyncTimer = null;
    }
    const textToFlush = hasUnsentChanges ? view.state.doc.toString() : undefined;
    hasUnsentChanges = false;
    vscode.postMessage({ type: 'openSource', text: textToFlush });
  });

  const settingsBtn = document.createElement('button');
  settingsBtn.type = 'button';
  settingsBtn.className = 'hm-tool-btn hm-settings-trigger';
  settingsBtn.textContent = '⚙';
  settingsBtn.title = 'Editor Settings (auto-saved)';
  settingsBtn.setAttribute('aria-label', 'Editor Settings');
  settingsBtn.addEventListener('mousedown', (e) => e.preventDefault());
  settingsBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleSettingsPopover();
  });

  modeSwitch.appendChild(liveBtn);
  modeSwitch.appendChild(previewBtn);
  modeSwitch.appendChild(sourceBtn);

  rightGroup.appendChild(readOnlyHint);
  rightGroup.appendChild(statsEl);
  rightGroup.appendChild(modeSwitch);
  rightGroup.appendChild(settingsBtn);

  toolbarEl.appendChild(leftGroup);
  toolbarEl.appendChild(rightGroup);

  buildSettingsPopover();

  toolbarRefs = {
    formatButtons,
    liveBtn,
    previewBtn,
    sourceBtn,
    settingsBtn,
    readOnlyHint,
    statsEl,
  };
}

function updateToolbarUI(): void {
  if (!toolbarRefs) {
    return;
  }
  toolbarRefs.liveBtn.classList.toggle('is-active', currentMode === 'live');
  toolbarRefs.previewBtn.classList.toggle('is-active', currentMode === 'preview');
  toolbarRefs.readOnlyHint.hidden = currentMode === 'live';
  const isLive = currentMode === 'live';
  for (const btn of toolbarRefs.formatButtons) {
    btn.disabled = !isLive;
  }
  if (view) {
    const { words, lines } = computeWordCount(view.state.doc.toString());
    toolbarRefs.statsEl.textContent = `${words} ${words === 1 ? 'word' : 'words'} · ${lines} ${lines === 1 ? 'line' : 'lines'}`;
  }
}

function initEditor(): void {
  buildToolbar();

  const saveCommand = () => {
    if (editSyncTimer !== null) {
      clearTimeout(editSyncTimer);
      editSyncTimer = null;
    }
    hasUnsentChanges = false;
    vscode.postMessage({ type: 'save', text: view.state.doc.toString() });
    return true;
  };

  const state = EditorState.create({
    doc: '',
    extensions: [
      history(),
      drawSelection(),
      dropCursor(),
      search({ top: true }),
      EditorView.lineWrapping,
      editableCompartment.of(EditorView.editable.of(true)),
      markdown({
        base: markdownLanguage,
        codeLanguages: languages,
        extensions: GFM,
      }),
      syntaxHighlighting(codeHighlightStyle),
      createLivePreviewExtension(resourceBridge),
      keymap.of([
        { key: 'Mod-s', run: saveCommand },
        { key: 'Mod-b', run: (v) => toggleInlineWrap(v, '**') },
        { key: 'Mod-i', run: (v) => toggleInlineWrap(v, '*') },
        { key: 'Mod-Shift-x', run: (v) => toggleInlineWrap(v, '~~') },
        { key: 'Mod-e', run: (v) => toggleInlineWrap(v, '`') },
        { key: 'Mod-k', run: (v) => insertMarkdownLink(v) },
        ...markdownKeymap,
        ...searchKeymap,
        ...historyKeymap,
        indentWithTab,
        ...defaultKeymap,
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) {
          updateToolbarUI();
          const isExternal = update.transactions.some((tr) =>
            tr.annotation(ExternalSyncAnnotation)
          );
          if (!isExternal) {
            scheduleEditSync();
          }
        }
      }),
    ],
  });

  view = new EditorView({
    state,
    parent: editorHostEl,
  });

  editorHostEl.addEventListener('mousedown', (event) => {
    if (currentMode !== 'live') {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target && (target === editorHostEl || target.classList.contains('cm-scroller'))) {
      requestAnimationFrame(() => view.focus());
    }
  });

  window.addEventListener('focus', () => {
    if (
      currentMode === 'live' &&
      (document.activeElement === null || document.activeElement === document.body)
    ) {
      view.focus();
    }
  });

  updateToolbarUI();
}

window.addEventListener('message', (event: MessageEvent<HostToWebviewMessage>) => {
  const message = event.data;
  if (!message || typeof message.type !== 'string') {
    return;
  }

  switch (message.type) {
    case 'load': {
      currentDocDirUri = message.docDirUri;
      resolvedResourceCache.clear();
      const targetMode = message.config?.defaultMode ?? 'live';
      const nextConfig = message.config ?? currentConfig;

      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: message.text },
        annotations: ExternalSyncAnnotation.of(true),
        effects: [
          setEditorModeEffect.of(targetMode),
          setEditorConfigEffect.of(nextConfig),
          setEditorFocusEffect.of(view.hasFocus),
          editableCompartment.reconfigure(EditorView.editable.of(targetMode === 'live')),
        ],
      });

      currentMode = targetMode;
      editorHostEl.classList.toggle('hm-mode-preview', targetMode === 'preview');
      editorHostEl.classList.toggle('hm-mode-live', targetMode === 'live');
      applyConfig(nextConfig);
      updateToolbarUI();
      if (targetMode === 'live' && document.hasFocus()) {
        view.focus();
      }
      break;
    }

    case 'update': {
      currentDocDirUri = message.docDirUri ?? currentDocDirUri;
      if (message.config) {
        applyConfig(message.config);
      }
      const currentText = view.state.doc.toString();
      const diff = computeMinimalTextChange(currentText, message.text);
      if (diff) {
        view.dispatch({
          changes: { from: diff.start, to: diff.end, insert: diff.insert },
          annotations: ExternalSyncAnnotation.of(true),
        });
        updateToolbarUI();
      }
      break;
    }

    case 'config': {
      applyConfig(message.config);
      break;
    }

    case 'toggleMode': {
      const activeMode = view.state.field(editorModeField);
      applyMode(activeMode === 'live' ? 'preview' : 'live');
      break;
    }

    case 'resolvedResource': {
      const cb = pendingResourceCallbacks.get(message.requestId);
      if (cb) {
        pendingResourceCallbacks.delete(message.requestId);
        if (message.resolvedUri) {
          cb(message.resolvedUri);
        }
      }
      break;
    }
  }
});

window.addEventListener('blur', () => {
  flushPendingEdit();
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    flushPendingEdit();
  }
});

initEditor();
vscode.postMessage({ type: 'ready' });
