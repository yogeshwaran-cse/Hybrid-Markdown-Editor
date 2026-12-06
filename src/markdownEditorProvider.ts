import * as crypto from 'crypto';
import * as path from 'path';
import * as vscode from 'vscode';
import {
  applyLineEnding,
  classifyLinkTarget,
  computeMinimalTextChange,
  normalizeLineEndings,
} from './textSync';

export interface EditorConfig {
  defaultMode: 'live' | 'preview';
  maxWidth: number;
  showToolbar: boolean;
  enableMath: boolean;
  enableMermaid: boolean;
}

interface WebviewMessage {
  type: string;
  text?: string;
  url?: string;
  src?: string;
  requestId?: number;
  key?: keyof EditorConfig;
  value?: unknown;
}

export class HybridMarkdownEditorProvider implements vscode.CustomTextEditorProvider {
  public static readonly viewType = 'hybridMarkdown.editor';

  private readonly activePanels = new Set<vscode.WebviewPanel>();

  constructor(private readonly context: vscode.ExtensionContext) {}

  public static register(
    context: vscode.ExtensionContext,
    provider = new HybridMarkdownEditorProvider(context)
  ): vscode.Disposable {
    return vscode.window.registerCustomEditorProvider(
      HybridMarkdownEditorProvider.viewType,
      provider,
      {
        webviewOptions: { retainContextWhenHidden: true },
        supportsMultipleEditorsPerDocument: true,
      }
    );
  }

  public toggleActivePanelMode(): void {
    for (const panel of this.activePanels) {
      if (panel.active) {
        void panel.webview.postMessage({ type: 'toggleMode' });
        return;
      }
    }
    const first = this.activePanels.values().next().value;
    if (first) {
      void first.webview.postMessage({ type: 'toggleMode' });
    }
  }

  public async resolveCustomTextEditor(
    document: vscode.TextDocument,
    webviewPanel: vscode.WebviewPanel,
    _token: vscode.CancellationToken
  ): Promise<void> {
    this.activePanels.add(webviewPanel);

    const docDirUri = this.getDocumentDirectoryUri(document.uri);
    const localResourceRoots = this.buildLocalResourceRoots(document.uri, docDirUri);

    webviewPanel.webview.options = {
      enableScripts: true,
      localResourceRoots,
    };

    webviewPanel.webview.html = this.getHtmlForWebview(webviewPanel.webview);

    const docBaseWebviewUri = this.getBaseWebviewUri(webviewPanel.webview, docDirUri);
    let lastWebviewLfText = normalizeLineEndings(document.getText());
    let isUpdatingFromWebview = false;
    let isApplyingQueue = false;
    let queuedLfText: string | null = null;
    let saveResolvers: Array<() => void> = [];

    const flushQueuedEdits = async (): Promise<void> => {
      if (isApplyingQueue) {
        return;
      }
      isApplyingQueue = true;
      try {
        while (queuedLfText !== null) {
          const targetLf = queuedLfText;
          queuedLfText = null;

          const currentDocText = document.getText();
          const currentLf = normalizeLineEndings(currentDocText);
          if (targetLf === currentLf) {
            lastWebviewLfText = targetLf;
            continue;
          }

          const eol = document.eol === vscode.EndOfLine.CRLF ? 'CRLF' : 'LF';
          const targetDocText = applyLineEnding(targetLf, eol);
          const change = computeMinimalTextChange(currentDocText, targetDocText);
          if (!change) {
            lastWebviewLfText = targetLf;
            continue;
          }

          lastWebviewLfText = targetLf;
          isUpdatingFromWebview = true;
          try {
            const edit = new vscode.WorkspaceEdit();
            const range = new vscode.Range(
              document.positionAt(change.start),
              document.positionAt(change.end)
            );
            edit.replace(document.uri, range, change.insert);
            const applied = await vscode.workspace.applyEdit(edit);
            if (!applied) {
              void vscode.window.showWarningMessage(
                'Could not apply Markdown edit to document (the file may be read-only).'
              );
            }
          } finally {
            isUpdatingFromWebview = false;
          }
        }
      } finally {
        isApplyingQueue = false;
        const pendingResolvers = saveResolvers;
        saveResolvers = [];
        for (const resolve of pendingResolvers) {
          resolve();
        }
      }
    };

    const enqueueEdit = (lfText: string, waitForCompletion = false): Promise<void> => {
      queuedLfText = normalizeLineEndings(lfText);
      const waitPromise = waitForCompletion
        ? new Promise<void>((resolve) => {
            saveResolvers.push(resolve);
          })
        : Promise.resolve();
      void flushQueuedEdits();
      return waitPromise;
    };

    const sendDocumentToWebview = (messageType: 'load' | 'update') => {
      const lfText = normalizeLineEndings(document.getText());
      lastWebviewLfText = lfText;
      void webviewPanel.webview.postMessage({
        type: messageType,
        text: lfText,
        docDirUri: docBaseWebviewUri,
        fileName: path.basename(document.uri.fsPath || document.uri.path || 'document.md'),
        config: this.readConfig(),
      });
    };

    const changeDocSub = vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.uri.toString() !== document.uri.toString()) {
        return;
      }
      if (event.contentChanges.length === 0) {
        return;
      }
      const currentLf = normalizeLineEndings(document.getText());
      if (isUpdatingFromWebview || currentLf === lastWebviewLfText) {
        return;
      }
      sendDocumentToWebview('update');
    });

    const changeConfigSub = vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration('hybridMarkdown')) {
        void webviewPanel.webview.postMessage({
          type: 'config',
          config: this.readConfig(),
        });
      }
    });

    const msgSub = webviewPanel.webview.onDidReceiveMessage(async (message: WebviewMessage) => {
      switch (message.type) {
        case 'ready': {
          sendDocumentToWebview('load');
          break;
        }
        case 'edit': {
          if (typeof message.text === 'string') {
            void enqueueEdit(message.text);
          }
          break;
        }
        case 'save': {
          if (typeof message.text === 'string') {
            await enqueueEdit(message.text, true);
          } else if (isApplyingQueue || queuedLfText !== null) {
            await new Promise<void>((resolve) => {
              saveResolvers.push(resolve);
            });
          }
          await document.save();
          break;
        }
        case 'openSource': {
          if (typeof message.text === 'string') {
            await enqueueEdit(message.text, true);
          }
          await vscode.commands.executeCommand('vscode.openWith', document.uri, 'default');
          break;
        }
        case 'openExternal': {
          if (typeof message.url === 'string') {
            await this.handleOpenLink(message.url, docDirUri);
          }
          break;
        }
        case 'resolveResource': {
          if (typeof message.src === 'string' && typeof message.requestId === 'number') {
            const resolvedUri = this.resolveResourceToWebviewUri(
              message.src,
              document.uri,
              docDirUri,
              webviewPanel.webview
            );
            void webviewPanel.webview.postMessage({
              type: 'resolvedResource',
              requestId: message.requestId,
              src: message.src,
              resolvedUri,
            });
          }
          break;
        }
        case 'updateConfig': {
          if (typeof message.key === 'string') {
            await this.updateSingleConfig(message.key, message.value);
          }
          break;
        }
        case 'resetConfig': {
          await this.resetAllConfig();
          break;
        }
        case 'openVsCodeSettings': {
          await vscode.commands.executeCommand('hybridMarkdown.openSettings');
          break;
        }
        case 'setDefaultEditor': {
          await vscode.commands.executeCommand('hybridMarkdown.setAsDefaultEditor');
          break;
        }
      }
    });

    webviewPanel.onDidDispose(() => {
      this.activePanels.delete(webviewPanel);
      changeDocSub.dispose();
      changeConfigSub.dispose();
      msgSub.dispose();
    });
  }

  private readConfig(): EditorConfig {
    const cfg = vscode.workspace.getConfiguration('hybridMarkdown');
    const rawMode = cfg.get<string>('defaultMode', 'live');
    return {
      defaultMode: rawMode === 'preview' ? 'preview' : 'live',
      maxWidth: cfg.get<number>('maxWidth', 860),
      showToolbar: cfg.get<boolean>('showToolbar', true),
      enableMath: cfg.get<boolean>('enableMath', true),
      enableMermaid: cfg.get<boolean>('enableMermaid', true),
    };
  }

  private async updateSingleConfig(key: string, value: unknown): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('hybridMarkdown');
    switch (key) {
      case 'defaultMode': {
        if (value === 'live' || value === 'preview') {
          await cfg.update('defaultMode', value, vscode.ConfigurationTarget.Global);
        }
        break;
      }
      case 'maxWidth': {
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          await cfg.update('maxWidth', Math.round(value), vscode.ConfigurationTarget.Global);
        }
        break;
      }
      case 'showToolbar':
      case 'enableMath':
      case 'enableMermaid': {
        if (typeof value === 'boolean') {
          await cfg.update(key, value, vscode.ConfigurationTarget.Global);
        }
        break;
      }
    }
  }

  private async resetAllConfig(): Promise<void> {
    const cfg = vscode.workspace.getConfiguration('hybridMarkdown');
    const keys: Array<keyof EditorConfig> = [
      'defaultMode',
      'maxWidth',
      'showToolbar',
      'enableMath',
      'enableMermaid',
    ];
    for (const key of keys) {
      await cfg.update(key, undefined, vscode.ConfigurationTarget.Global);
    }
  }

  private getDocumentDirectoryUri(documentUri: vscode.Uri): vscode.Uri | undefined {
    if (documentUri.scheme === 'untitled') {
      return vscode.workspace.workspaceFolders?.[0]?.uri;
    }
    return vscode.Uri.joinPath(documentUri, '..');
  }

  private buildLocalResourceRoots(
    documentUri: vscode.Uri,
    docDirUri: vscode.Uri | undefined
  ): vscode.Uri[] {
    const roots: vscode.Uri[] = [vscode.Uri.joinPath(this.context.extensionUri, 'dist')];
    const seen = new Set(roots.map((uri) => uri.toString()));

    const addRoot = (uri: vscode.Uri | undefined) => {
      if (!uri) {
        return;
      }
      const key = uri.toString();
      if (!seen.has(key)) {
        seen.add(key);
        roots.push(uri);
      }
    };

    const workspaceFolder = vscode.workspace.getWorkspaceFolder(documentUri);
    addRoot(workspaceFolder?.uri);
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      addRoot(folder.uri);
    }
    addRoot(docDirUri);

    return roots;
  }

  private getBaseWebviewUri(
    webview: vscode.Webview,
    docDirUri: vscode.Uri | undefined
  ): string | undefined {
    if (!docDirUri) {
      return undefined;
    }
    const base = webview.asWebviewUri(docDirUri).toString();
    return base.endsWith('/') ? base : `${base}/`;
  }

  private resolveResourceToWebviewUri(
    rawSrc: string,
    documentUri: vscode.Uri,
    docDirUri: vscode.Uri | undefined,
    webview: vscode.Webview
  ): string | null {
    const trimmed = rawSrc.trim();
    if (!trimmed) {
      return null;
    }

    if (/^(https?:|data:|vscode-webview-resource:)/i.test(trimmed)) {
      return trimmed;
    }

    try {
      const cleaned = decodeURIComponent(trimmed.split(/[?#]/)[0]);
      if (cleaned.startsWith('/')) {
        const wsFolder =
          vscode.workspace.getWorkspaceFolder(documentUri) ??
          vscode.workspace.workspaceFolders?.[0];
        if (wsFolder) {
          const target = vscode.Uri.joinPath(wsFolder.uri, cleaned.slice(1));
          return webview.asWebviewUri(target).toString();
        }
      }

      if (docDirUri) {
        const target = vscode.Uri.joinPath(docDirUri, cleaned);
        return webview.asWebviewUri(target).toString();
      }
    } catch {
      return null;
    }

    return null;
  }

  private async handleOpenLink(
    rawUrl: string,
    docDirUri: vscode.Uri | undefined
  ): Promise<void> {
    const classified = classifyLinkTarget(rawUrl);
    if (classified.kind === 'external') {
      await vscode.env.openExternal(vscode.Uri.parse(classified.url));
      return;
    }

    if (classified.kind === 'relative' && classified.path && docDirUri) {
      const targetUri = vscode.Uri.joinPath(docDirUri, classified.path);
      try {
        await vscode.commands.executeCommand('vscode.open', targetUri);
      } catch {
        void vscode.window.showWarningMessage(`Could not open linked file: ${classified.path}`);
      }
    }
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
    content="default-src 'none'; img-src ${webview.cspSource} https: data:; font-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';"
  />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link href="${styleUri}" rel="stylesheet" />
  <title>Hybrid Markdown Editor</title>
</head>
<body>
  <div id="app">
    <header id="toolbar" class="hm-toolbar" role="toolbar" aria-label="Markdown Editor Toolbar"></header>
    <main id="editor" class="hm-editor-host"></main>
  </div>
  <script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
  }
}
