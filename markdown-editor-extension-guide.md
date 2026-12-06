# Building a Hybrid Live-Preview Markdown Editor Extension in VS Code

## 1. Is It Possible?

**Yes.** You can build a VS Code extension that opens `.md` files directly in a **rendered Markdown view** while still giving users a **mix of syntax and rendered view**—just like **Obsidian's Live Preview**, **Typora**, or **Vditor's Instant Rendering** mode.

In this model:
- By default, the document renders visually as formatted Markdown (scaled headings, styled bold/italic, clickable links, formatted tables, rendered code blocks, interactive task checkboxes, and inline images).
- When the cursor enters a Markdown construct (e.g., `# Heading`, `**bold**`, `[label](url)`, or a fenced code block), the raw Markdown syntax appears at the cursor so you can edit it directly.
- When the cursor moves away, that line or block snaps back into the rendered Markdown view.

---

## 2. Architecture Options in VS Code

VS Code exposes two main extension APIs for custom Markdown experiences. Only one supports rendering as a rich Markdown view.

| Capability | `CustomTextEditorProvider` + Webview *(Recommended)* | Native `TextEditor` + `TextEditorDecorationType` |
| :--- | :--- | :--- |
| **Visual Rendering** | Full HTML/CSS/DOM control (true Markdown view) | Restricted to monospace editor CSS decorations |
| **Heading Sizes & Spacing** | True variable font sizes and margins | Locked to VS Code's uniform line height |
| **Tables, Images & Diagrams** | Full interactive rendering (tables, images, Mermaid, KaTeX) | Cannot render inline rich HTML tables or images |
| **Cursor Syntax Reveal** | Smooth via CodeMirror 6 / ProseMirror | Clunky cursor movement across CSS-hidden characters |
| **File Save, Dirty Dot, Git** | Handled natively by VS Code's `TextDocument` | Handled natively by VS Code |
| **Native VS Code Editor Plugins** | Isolated (Vim/multi-cursor plugins don't run inside Webviews) | Works automatically |

**Verdict:** Use **`CustomTextEditorProvider` + a Webview** so VS Code manages the underlying `.md` text file (`TextDocument`) while your Webview handles hybrid rendering and editing.

---

## 3. Choosing the Webview Editor Engine

Inside the Webview, avoid building a Markdown editor from raw `contenteditable` HTML. Pick an engine that matches the UX you want:

1. **CodeMirror 6 *(Best for Obsidian-style "Mix of Syntax & View")***
   - The editor state *is* plain Markdown text, parsed incrementally via `@codemirror/lang-markdown` (Lezer syntax tree).
   - A `ViewPlugin` / `StateField` inspects the syntax tree: for any node **not** overlapping the cursor/selection, it hides syntax tokens (`#`, `**`, `` ` ``) with `Decoration.replace` or renders rich HTML widgets (`Decoration.widget`) for images, tables, checkboxes, and math.
   - Moving the cursor into a line automatically reveals the raw Markdown syntax for exact editing.
2. **Vditor *(Fastest to Ship Hybrid Modes)***
   - Ships with **Instant Rendering (`ir`)**, **WYSIWYG**, and **Split View** modes built in, plus tables, KaTeX math, and Mermaid diagrams.
3. **Milkdown / Tiptap (ProseMirror) *(Best for Typora/Notion-style Block WYSIWYG)***
   - Renders block-level rich text and converts Markdown input shortcuts (`# `, `- `, `> `, ```` ``` ````) live, serializing changes back to Markdown text.

---

## 4. Recommended Project Structure

```text
markdown-hybrid-editor/
├── package.json
├── tsconfig.json
├── esbuild.js                 # Bundles extension host + webview frontend
├── src/
│   ├── extension.ts           # Extension entry point
│   └── markdownEditorProvider.ts
└── webview/
    ├── index.ts               # CodeMirror 6 / Milkdown / Vditor setup
    ├── livePreviewPlugin.ts   # Cursor-aware syntax reveal & widget rendering
    └── styles.css             # Uses VS Code --vscode-* theme variables
```

---

## 5. Implementation Blueprint

### Step 1: Declare the Custom Editor in `package.json`

Set `"priority": "default"` if you want `.md` files to open directly in the rendered Markdown view automatically, or `"option"` if users should opt in via **Reopen Editor With...**.

```json
{
  "name": "markdown-hybrid-editor",
  "displayName": "Hybrid Markdown Editor",
  "version": "0.1.0",
  "engines": {
    "vscode": "^1.90.0"
  },
  "main": "./dist/extension.js",
  "contributes": {
    "customEditors": [
      {
        "viewType": "hybridMarkdown.editor",
        "displayName": "Hybrid Markdown Editor",
        "selector": [
          {
            "filenamePattern": "*.md"
          }
        ],
        "priority": "default"
      }
    ],
    "commands": [
      {
        "command": "hybridMarkdown.openSource",
        "title": "Open Raw Markdown Source",
        "icon": "$(code)"
      }
    ],
    "menus": {
      "editor/title": [
        {
          "command": "hybridMarkdown.openSource",
          "when": "activeCustomEditorId == hybridMarkdown.editor",
          "group": "navigation"
        }
      ]
    }
  }
}
```

### Step 2: Register the Provider in `src/extension.ts`

```typescript
import * as vscode from 'vscode';
import { HybridMarkdownEditorProvider } from './markdownEditorProvider';

export function activate(context: vscode.ExtensionContext) {
  context.subscriptions.push(
    HybridMarkdownEditorProvider.register(context)
  );

  // Escape hatch to switch back to VS Code's standard raw text editor
  context.subscriptions.push(
    vscode.commands.registerCommand('hybridMarkdown.openSource', async () => {
      const tab = vscode.window.tabGroups.activeTabGroup.activeTab;
      const input = tab?.input as { uri?: vscode.Uri } | undefined;
      if (input?.uri) {
        await vscode.commands.executeCommand('vscode.openWith', input.uri, 'default');
      }
    })
  );
}
```

### Step 3: Implement `src/markdownEditorProvider.ts`

Key responsibilities:
- Load the bundled Webview script securely with a **Content Security Policy (CSP)** and `nonce`.
- Sync `TextDocument` -> Webview on load and on external changes (e.g., Git checkout or edits in another tab).
- Sync Webview -> `TextDocument` using `WorkspaceEdit`.
- **Prevent echo loops:** Do not re-push text back into the Webview when the document update came from the Webview itself, or the cursor will jump.

```typescript
import * as vscode from 'vscode';
import * as crypto from 'crypto';

export class HybridMarkdownEditorProvider implements vscode.CustomTextEditorProvider {
  public static readonly viewType = 'hybridMarkdown.editor';

  constructor(private readonly context: vscode.ExtensionContext) {}

  public static register(context: vscode.ExtensionContext): vscode.Disposable {
    return vscode.window.registerCustomEditorProvider(
      HybridMarkdownEditorProvider.viewType,
      new HybridMarkdownEditorProvider(context),
      {
        webviewOptions: { retainContextWhenHidden: true },
        supportsMultipleEditorsPerDocument: true
      }
    );
  }

  public async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.context.extensionUri, 'dist'),
        ...(workspaceFolder ? [workspaceFolder.uri] : [])
      ]
    };

    webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview);

    // Track last text synced from the webview to avoid echoing edits back
    let lastWebviewText = document.getText();
    let isUpdatingFromWebview = false;

    const sendDocumentToWebview = () => {
      const text = document.getText();
      lastWebviewText = text;
      webviewPanel.webview.postMessage({ type: 'load', text });
    };

    const changeDocSub = vscode.workspace.onDidChangeTextDocument((e) => {
      if (e.document.uri.toString() !== document.uri.toString()) {
        return;
      }
      // Ignore metadata/dirty-state-only events
      if (e.contentChanges.length === 0) {
        return;
      }
      const currentText = document.getText();
      if (isUpdatingFromWebview || currentText === lastWebviewText) {
        return;
      }
      sendDocumentToWebview();
    });

    const msgSub = webviewPanel.webview.onDidReceiveMessage(async (message) => {
      if (message.type === 'ready') {
        sendDocumentToWebview();
      } else if (message.type === 'edit' && typeof message.text === 'string') {
        if (message.text === document.getText()) {
          return;
        }
        lastWebviewText = message.text;
        isUpdatingFromWebview = true;
        try {
          const edit = new vscode.WorkspaceEdit();
          const fullRange = new vscode.Range(
            new vscode.Position(0, 0),
            document.positionAt(document.getText().length)
          );
          edit.replace(document.uri, fullRange, message.text);
          await vscode.workspace.applyEdit(edit);
        } finally {
          isUpdatingFromWebview = false;
        }
      }
    });

    webviewPanel.onDidDispose(() => {
      changeDocSub.dispose();
      msgSub.dispose();
    });
  }

  private getHtmlForWebview(webview: vscode.Webview): string {
    const scriptUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.js')
    );
    const styleUri = webview.asWebviewUri(
      vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.css')
    );
    const nonce = crypto.randomBytes(16).toString('hex');

    return /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; img-src ${webview.cspSource} https: data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';"
  />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link href="${styleUri}" rel="stylesheet" />
  <title>Hybrid Markdown Editor</title>
</head>
<body>
  <div id="editor"></div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
```

### Step 4: Hybrid Live-Preview Logic in `webview/` (CodeMirror 6 Pattern)

This is the core mechanism that makes it **render as Markdown view while keeping syntax editable**:

1. Parse the document with `@codemirror/lang-markdown`.
2. On every view or selection update, walk the visible syntax tree (`syntaxTree(view.state).iterate(...)`).
3. Check if the user's cursor or selection overlaps a syntax node (or its line):
   - **If overlapping:** Do **not** hide the syntax tokens (`# `, `**`, `[`, `](url)`, ```` ``` ````) so the user can edit raw Markdown directly.
   - **If not overlapping:**
     - Replace marker tokens (`HeaderMark`, `EmphasisMark`, `CodeMark`) with empty `Decoration.replace({})`.
     - Apply styled classes (`Decoration.mark({ class: 'cm-heading-1' })`, `cm-bold`, `cm-italic`, `cm-inline-code`).
     - Replace block constructs (tables, task checkboxes, images, Mermaid blocks, horizontal rules) with interactive `WidgetType` DOM widgets.
4. On document change in the Webview, debounce slightly (or send incremental diffs) via `vscode.postMessage({ type: 'edit', text })`.

---

## 6. Critical Details for a Polished Extension

- **Match VS Code Themes Automatically:** Use VS Code's injected CSS variables (`--vscode-editor-background`, `--vscode-editor-foreground`, `--vscode-textLink-foreground`, `--vscode-textCodeBlock-background`, `--vscode-widget-border`) in `webview/styles.css`.
- **Resolve Relative Images:** A relative link like `![diagram](./diagram.png)` will not load directly inside a Webview without rewriting it through `webview.asWebviewUri(...)` on the extension host (or sending a resource base URI to the Webview).
- **Undo/Redo Integrity:** When using `WorkspaceEdit` on every change, rapid typing can flood VS Code's undo stack unless edits are debounced or grouped, or unless undo/redo (`Ctrl+Z` / `Ctrl+Y`) is wired cleanly to the Webview engine while syncing snapshots to `TextDocument`.
- **Incremental Text Edits (Better Than Full Replace):** For large files, sending minimal range edits (or line diffs) into `WorkspaceEdit` avoids slow full-document re-tokenization.
- **Mode Toggle Button:** Give users a quick toolbar or title-bar toggle between **Live Preview (Hybrid)**, **Pure Preview**, and **Raw Source**.

---

## 7. Testing Against `dummy.md`

Once scaffolded and launched via **`F5` (Extension Development Host)**:
1. Open [dummy.md](./dummy.md) in the Extension Development Host window.
2. Verify it opens directly in the rendered Markdown view rather than raw syntax text.
3. Click onto a heading, bold span, link, blockquote, task checkbox, table, and fenced code block to verify syntax reveals on cursor focus and re-renders when moving away.
4. Edit content inside the hybrid view, verify the VS Code dirty indicator (`●`) updates, save with `Ctrl+S`, and confirm the raw `.md` file on disk stays clean standard Markdown.
5. Modify `dummy.md` externally (or via the raw **Text Editor**) and verify the hybrid editor updates without losing state.
