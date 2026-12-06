export type EditorMode = 'live' | 'preview';

export interface EditorConfig {
  defaultMode: EditorMode;
  maxWidth: number;
  showToolbar: boolean;
  enableMath: boolean;
  enableMermaid: boolean;
}

export interface HostLoadMessage {
  type: 'load' | 'update';
  text: string;
  docDirUri?: string;
  fileName?: string;
  config?: EditorConfig;
}

export interface HostConfigMessage {
  type: 'config';
  config: EditorConfig;
}

export interface HostToggleModeMessage {
  type: 'toggleMode';
}

export interface HostResolvedResourceMessage {
  type: 'resolvedResource';
  requestId: number;
  src: string;
  resolvedUri: string | null;
}

export type HostToWebviewMessage =
  | HostLoadMessage
  | HostConfigMessage
  | HostToggleModeMessage
  | HostResolvedResourceMessage;

export interface ResourceBridge {
  resolveImageSrc: (rawSrc: string, onResolved: (uri: string) => void) => string | null;
  openLink: (url: string) => void;
}
