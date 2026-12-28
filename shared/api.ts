import type { BrowserImportReport, CredentialAnswer, CredentialImportResult, CredentialImportSource, CredentialList, CredentialSettings, CredentialSettingsView } from './credentials';
import type { SidebarRequest, SidebarUi } from './sidebar-peek';
import type { SpaceTheme } from './space-theme';
import type { PaletteAction, PaletteData, ShellCommand } from './tab-palette';
import type { BrowserState, MediaType, PermissionAnswer, SavedMediaPermission, Space } from './types';
import type { PreviewAction, PreviewData } from './link-preview';

export interface ArcImportResult { canceled: boolean; spaces: number; folders: number; tabs: number }
export interface ContentBounds { x: number; y: number; width: number; height: number }
export type ZoomDirection = 'in' | 'out' | 'reset';

/**
 * What the preload exposes to Havril's own renderers as `window.northstar`. The preload is checked against this, and
 * the renderers use it, so both sides change together.
 */
export interface NorthstarAPI {
  onPreview(callback: (data: PreviewData | null) => void): () => void;
  previewAction(action: PreviewAction): void;
  onNewTab(callback: (data: PaletteData | null) => void): () => void;
  finishNewTab(action?: PaletteAction): void;
  onPaletteCommand(callback: (command: ShellCommand) => void): () => void;
  getState(): Promise<BrowserState>;
  createTab(input?: string): Promise<void>;
  selectTab(id: string): Promise<void>;
  closeTab(id: string): Promise<void>;
  togglePin(id: string): Promise<void>;
  toggleFavorite(id: string): Promise<void>;
  createFolder(name: string, parentId?: string): Promise<void>;
  moveTab(id: string, folderId: string | null, beforeTabId?: string): Promise<void>;
  renameFolder(id: string, name: string): Promise<void>;
  deleteFolder(id: string): Promise<void>;
  archiveTab(id: string): Promise<void>;
  restoreTab(id: string): Promise<void>;
  openSplit(id: string): Promise<void>;
  closeSplit(): Promise<void>;
  showSpaceActions(id: string): void;
  saveSpaceTheme(id: string, theme: SpaceTheme): Promise<void>;
  onEditSpaceTheme(callback: (space: Space) => void): () => void;
  createSpace(name: string): Promise<void>;
  importArc(): Promise<ArcImportResult>;
  selectSpace(id: string): Promise<void>;
  navigate(input: string): Promise<void>;
  goBack(): Promise<void>;
  goForward(): Promise<void>;
  reload(): Promise<void>;
  findInPage(text: string, findNext?: boolean, forward?: boolean): Promise<void>;
  stopFind(): Promise<void>;
  setZoom(direction: ZoomDirection): Promise<void>;
  toggleMiniPlayer(): Promise<boolean>;
  setAdBlockEnabled(enabled: boolean): Promise<void>;
  toggleSiteBlocking(host: string): Promise<boolean | undefined>;
  respondPermission(id: string, answer: PermissionAnswer): Promise<void>;
  mediaPermissions(): Promise<SavedMediaPermission[]>;
  removeMediaPermission(origin: string, device: MediaType): Promise<SavedMediaPermission[]>;
  revealDownload(path: string): Promise<void>;
  respondCredentialPrompt(id: string, answer: CredentialAnswer): Promise<void>;
  listCredentials(): Promise<CredentialList>;
  /** After Touch ID; null if the user cancelled it. */
  revealPassword(id: string): Promise<string | null>;
  copyCredential(id: string, field: 'username' | 'password'): Promise<boolean>;
  updateLogin(id: string, changes: { username?: string; password?: string }): Promise<void>;
  deleteLogin(id: string): Promise<void>;
  deletePasskey(id: string): Promise<void>;
  allowSaving(origin: string): Promise<void>;
  credentialImportSources(): Promise<CredentialImportSource[]>;
  /** From a browser profile, or with no source, from a file the user picks. */
  importCredentials(sourceId?: string): Promise<CredentialImportResult>;
  onCredentialsChanged(callback: () => void): () => void;
  /** Opens the Settings pop-up in Havril's window, from wherever the request comes. */
  openSettings(): void;
  credentialSettings(): Promise<CredentialSettingsView>;
  updateCredentialSettings(changes: Partial<CredentialSettings>): Promise<CredentialSettingsView>;
  /** Imports now from the browser profiles chosen in Settings. */
  importFromBrowsers(): Promise<BrowserImportReport>;
  /** The answer to the offer to import from other browsers. */
  answerImportOffer(action: 'import' | 'choose' | 'dismiss'): Promise<void>;
  /** After Havril imported from other browsers on its own. */
  onBrowsersImported(callback: (report: BrowserImportReport) => void): () => void;
  setContentBounds(bounds: ContentBounds): void;
  setSidebarCollapsed(collapsed: boolean): void;
  onSidebarPeek(callback: (peeking: boolean, slide: boolean) => void): () => void;
  syncSidebarUi(ui: SidebarUi): void;
  onSidebarUi(callback: (ui: SidebarUi) => void): () => void;
  sendSidebarRequest(request: SidebarRequest): void;
  onSidebarRequest(callback: (request: SidebarRequest) => void): () => void;
  focusPage(): void;
  setOverlayOpen(open: boolean): void;
  onState(callback: (state: BrowserState) => void): () => void;
  onFocusCommandBar(callback: (address: string) => void): () => void;
  onFocusFind(callback: () => void): () => void;
}
