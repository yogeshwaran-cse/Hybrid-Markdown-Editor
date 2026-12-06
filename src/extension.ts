import * as vscode from 'vscode';
import { HybridMarkdownEditorProvider } from './markdownEditorProvider';

function resolveTargetUri(arg?: unknown): vscode.Uri | undefined {
  if (arg instanceof vscode.Uri) {
    return arg;
  }

  const activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;
  const input = activeTab?.input as { uri?: vscode.Uri } | undefined;
  if (input?.uri) {
    return input.uri;
  }

  return vscode.window.activeTextEditor?.document.uri;
}

async function ensureLivePreviewFirst(context: vscode.ExtensionContext): Promise<void> {
  const cfg = vscode.workspace.getConfiguration('hybridMarkdown');
  const enabled = cfg.get<boolean>('openLivePreviewFirst', false);
  if (!enabled) {
    return;
  }

  const initializedKey = 'hybridMarkdown.initializedEditorAssociations';
  if (!context.globalState.get<boolean>(initializedKey, false)) {
    const workbenchConfig = vscode.workspace.getConfiguration('workbench');
    const existing = workbenchConfig.get<Record<string, string>>('editorAssociations') ?? {};
    if (
      existing['*.md'] !== HybridMarkdownEditorProvider.viewType ||
      existing['*.markdown'] !== HybridMarkdownEditorProvider.viewType
    ) {
      await workbenchConfig.update(
        'editorAssociations',
        {
          ...existing,
          '*.md': HybridMarkdownEditorProvider.viewType,
          '*.markdown': HybridMarkdownEditorProvider.viewType,
        },
        vscode.ConfigurationTarget.Global
      );
    }
    await context.globalState.update(initializedKey, true);
  }

  // If VS Code restored or opened a Markdown file in the raw text editor on startup,
  // switch the active tab to Live Preview first.
  const activeTab = vscode.window.tabGroups.activeTabGroup.activeTab;
  if (
    activeTab?.input instanceof vscode.TabInputText &&
    /\.(md|markdown)$/i.test(activeTab.input.uri.path)
  ) {
    await vscode.commands.executeCommand(
      'vscode.openWith',
      activeTab.input.uri,
      HybridMarkdownEditorProvider.viewType
    );
  }
}

export function activate(context: vscode.ExtensionContext): void {
  const provider = new HybridMarkdownEditorProvider(context);
  context.subscriptions.push(HybridMarkdownEditorProvider.register(context, provider));

  void ensureLivePreviewFirst(context);

  // Escape hatch to switch back to VS Code's standard raw text editor.
  context.subscriptions.push(
    vscode.commands.registerCommand('hybridMarkdown.openSource', async (uri?: vscode.Uri) => {
      const targetUri = resolveTargetUri(uri);
      if (targetUri) {
        await vscode.commands.executeCommand('vscode.openWith', targetUri, 'default');
      }
    })
  );

  // Switch from raw text editor back to the Hybrid Markdown Editor.
  context.subscriptions.push(
    vscode.commands.registerCommand('hybridMarkdown.openHybrid', async (uri?: vscode.Uri) => {
      const targetUri = resolveTargetUri(uri);
      if (targetUri) {
        await vscode.commands.executeCommand(
          'vscode.openWith',
          targetUri,
          HybridMarkdownEditorProvider.viewType
        );
      }
    })
  );

  // Toggle between Live Preview (Hybrid) and Pure Preview in the active editor panel.
  context.subscriptions.push(
    vscode.commands.registerCommand('hybridMarkdown.toggleMode', () => {
      provider.toggleActivePanelMode();
    })
  );

  // Open VS Code's graphical Settings UI filtered to Hybrid Markdown Editor settings.
  context.subscriptions.push(
    vscode.commands.registerCommand('hybridMarkdown.openSettings', async () => {
      await vscode.commands.executeCommand('workbench.action.openSettings', 'hybridMarkdown.');
    })
  );

  // Automatically associate *.md and *.markdown with Hybrid Markdown Editor in user settings.
  context.subscriptions.push(
    vscode.commands.registerCommand('hybridMarkdown.setAsDefaultEditor', async () => {
      const workbenchConfig = vscode.workspace.getConfiguration('workbench');
      const existing = workbenchConfig.get<Record<string, string>>('editorAssociations') ?? {};
      await workbenchConfig.update(
        'editorAssociations',
        {
          ...existing,
          '*.md': HybridMarkdownEditorProvider.viewType,
          '*.markdown': HybridMarkdownEditorProvider.viewType,
        },
        vscode.ConfigurationTarget.Global
      );
      void vscode.window.showInformationMessage(
        'Hybrid Markdown Editor is now set as the default editor for *.md and *.markdown files.'
      );
    })
  );
}

export function deactivate(): void {
  // All disposables are tracked in context.subscriptions.
}
