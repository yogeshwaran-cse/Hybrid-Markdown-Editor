# Hybrid Markdown Editor

An **Obsidian-style hybrid Live Preview editor** for `.md` and `.markdown` files in Visual Studio Code, built with `CustomTextEditorProvider` and **CodeMirror 6**.

Markdown renders visually by default—scaled headings, styled inline formatting, nested blockquotes, interactive task checkboxes, formatted GFM tables, inline images, syntax-highlighted code blocks, KaTeX math, and Mermaid diagrams. Hover any rendered construct to peek at its raw Markdown syntax, click into any line or block to edit raw Markdown inline, and watch it snap cleanly back to rendered view when your cursor moves away.

---

## Features

- **Hybrid Live Preview (Default):** Cursor-aware syntax reveal powered by `@codemirror/lang-markdown` and Lezer GFM AST parsing.
- **Hover Raw Syntax Preview:** Hover the mouse over rendered Markdown elements (headings, bold, italic, links, images, `<kbd>`, tables, code blocks, blockquotes, horizontal rules) to inspect the raw Markdown source without layout jitter, with one-click jump-to-edit.
- **Three View Modes:**
  - **Live Preview** — Editable Markdown with syntax hidden outside the active cursor/selection.
  - **Pure Preview** — Read-only rendered view without syntax reveal on click, keeping text selection, single-click link opening, and interactive task checkboxes.
  - **Raw Source** — Instant switch (`vscode.openWith` `'default'`) to VS Code's standard text editor sharing the same `TextDocument`, plus a title-bar button to switch back to Hybrid Markdown Editor.
- **Rich Markdown & GFM Rendering:**
  - **Headings (`#`–`######`, Setext):** Scaled typography with heading marks hidden until focused.
  - **Inline Formatting:** `**bold**`, `*italic*`, `***bold and italic***`, `~~strikethrough~~`, `` `inline code` ``, escaped characters (`\*`, `` \` ``), and `<kbd>...</kbd>` keycaps.
  - **Links & Autolinks:** `[label](https://example.com)`, `[label](https://example.com "title")`, `<https://...>`, bare `https://...` URLs, and relative workspace file links (open via `↗` button or `Ctrl/Cmd+Click` in Live Preview, or single click in Pure Preview).
  - **Blockquotes:** Single and nested (`> >`) blockquotes with per-line syntax reveal.
  - **Lists & Interactive Task Checkboxes:** Nested unordered bullets (`•`, `◦`, `▪`), ordered lists, and clickable `- [ ]` / `- [x]` checkboxes that update the underlying Markdown text directly.
  - **Fenced Code Blocks:** Syntax highlighting via `@codemirror/language-data`, language badge header, and one-click **Copy** button when the cursor is outside the block.
  - **GFM Tables:** Rendered HTML `<table>` respecting column alignments (`:---`, `:---:`, `---:`), inline formatting inside cells, and click-to-edit source reveal.
  - **Images:** Supports HTTPS/data URLs and relative workspace/document images resolved safely through `webview.asWebviewUri`, with a fallback card if an image fails to load.
  - **KaTeX Math & Mermaid Diagrams:** Renders inline `$...$` and block `$$...$$` LaTeX formulas via KaTeX and ```` ```mermaid ```` blocks into theme-aware SVG diagrams.
- **Native VS Code Integration:**
  - Adapts automatically to Light, Dark, and High Contrast VS Code themes via `--vscode-*` CSS variables.
  - Bidirectional `TextDocument` sync with minimal range edits, CRLF/LF preservation, echo-loop prevention, dirty indicator (`●`), and external edit updates (e.g., split raw editor or Git checkout).
  - Compact formatting toolbar, in-editor quick settings (`⚙`), and Find & Replace (`Ctrl+F` / `Cmd+F`).

---

## Commands & Shortcuts

### VS Code Commands

| Command ID | Title | Description |
| :--- | :--- | :--- |
| `hybridMarkdown.toggleMode` | **Hybrid Markdown: Toggle Live Preview / Pure Preview** | Switches between Live Preview and Pure Preview in the active editor |
| `hybridMarkdown.openSource` | **Hybrid Markdown: Open Raw Markdown Source** | Reopens the active Markdown file in VS Code's standard text editor |
| `hybridMarkdown.openHybrid` | **Hybrid Markdown: Open in Hybrid Markdown Editor** | Reopens a raw Markdown tab in Hybrid Markdown Editor |
| `hybridMarkdown.openSettings` | **Hybrid Markdown: Open Extension Settings** | Opens VS Code's graphical Settings UI filtered to Hybrid Markdown settings |
| `hybridMarkdown.setAsDefaultEditor` | **Hybrid Markdown: Set as Default Editor for Markdown Files** | Writes `*.md` and `*.markdown` into `workbench.editorAssociations` |

### Editor Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+S` / `Cmd+S` | Flush pending edits and save document |
| `Ctrl+B` / `Cmd+B` | Toggle `**bold**` |
| `Ctrl+I` / `Cmd+I` | Toggle `*italic*` |
| `Ctrl+Shift+X` / `Cmd+Shift+X` | Toggle `~~strikethrough~~` |
| `Ctrl+E` / `Cmd+E` | Toggle `` `inline code` `` |
| `Ctrl+K` / `Cmd+K` | Insert Markdown link `[text](https://)` |
| `Ctrl+F` / `Cmd+F` | Open in-editor Find & Replace |
| `Ctrl+Z` / `Ctrl+Y` | Undo / Redo |

---

## Extension Settings

All settings are registered automatically with sensible defaults—no manual `settings.json` editing is required. Customize them directly from the **`⚙`** menu in the editor toolbar or in VS Code Settings (`Ctrl+,` / `Cmd+,`):

| Setting | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `hybridMarkdown.defaultMode` | `"live" \| "preview"` | `"live"` | Default view mode when opening a Markdown file |
| `hybridMarkdown.openLivePreviewFirst` | `boolean` | `false` | Automatically write `*.md` / `*.markdown` into `workbench.editorAssociations` and switch raw Markdown tabs to Live Preview on activation |
| `hybridMarkdown.maxWidth` | `number` | `860` | Maximum content width in pixels (`0` for full width) |
| `hybridMarkdown.showToolbar` | `boolean` | `true` | Show or hide the compact formatting and mode toolbar |
| `hybridMarkdown.enableMath` | `boolean` | `true` | Render inline `$...$` and block `$$...$$` math with KaTeX |
| `hybridMarkdown.enableMermaid` | `boolean` | `true` | Render fenced ```` ```mermaid ```` blocks as SVG diagrams |

---

## Development & Packaging

### Build & Test

```bash
npm install
npm run package
```

| Script | Description |
| :--- | :--- |
| `npm run build` | Production esbuild bundle into `dist/` (minified, cleans previous `dist/`) |
| `npm run build:dev` | Development esbuild bundle with sourcemaps |
| `npm run watch` | Continuous rebuild for extension host and webview during `F5` development |
| `npm run check` | Strict TypeScript type-checking (`tsc --noEmit`) |
| `npm test` | Run Vitest unit and jsdom DOM integration tests |
| `npm run package` | Run `check`, `build`, and `test` sequentially |

### Local Testing (`F5`) & Creating a `.vsix`

1. Open this folder in VS Code and press **`F5`** to launch the Extension Development Host with `dummy.md`.
2. Before publishing to the VS Code Marketplace, update `"publisher"` (and add `"repository"`) in `package.json`.
3. Package or publish with `@vscode/vsce`:

```bash
npx @vscode/vsce package
code --install-extension markdown-hybrid-editor-0.1.0.vsix
```
