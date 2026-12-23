import type { SidebarRequest, SidebarUi } from './sidebar-peek';
import type { SpaceTheme } from './space-theme';
import type { PaletteAction, PaletteCommand, PaletteData } from './tab-palette';
import type { BrowserState, Space } from './types';

export interface ArcImportResult { canceled: boolean; spaces: number; folders: number; tabs: number }
export interface ContentBounds { x: number; y: number; width: number; height: number }
export type ZoomDirection = 'in' | 'out' | 'reset';

/**
 * What the preload exposes to Havril's own renderers as `window.northstar`. The preload is checked against this, and
 * the renderers use it, so both sides change together.
 */
export interface NorthstarAPI {
  onNewTab(callback: (data: PaletteData | null) => void): () => void;
  finishNewTab(action?: PaletteAction): void;
  onPaletteCommand(callback: (command: PaletteCommand) => void): () => void;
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
  respondPermission(id: string, allow: boolean): Promise<void>;
  revealDownload(path: string): Promise<void>;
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
