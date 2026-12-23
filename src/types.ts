import type { PaletteAction, PaletteCommand, PaletteData } from '../electron/tab-palette';
import type { SidebarRequest, SidebarUi } from '../electron/sidebar-peek';
import type { Space } from '../electron/types';
import type { SpaceTheme } from '../electron/space-theme';
export type { Space };
export interface BrowserTab { id: string; spaceId: string; title: string; url: string; favicon?: string; pinned: boolean; favorite: boolean; folderId?: string; position: number; createdAt: number; lastActiveAt: number; archived: boolean }
export interface Folder { id: string; spaceId: string; name: string; parentId?: string; pinned: boolean; position: number; createdAt: number }
export interface HistoryEntry { id: number; tabId?: string; url: string; title: string; visitedAt: number }
export interface DownloadEntry { id: string; url: string; filename: string; path?: string; state: 'progressing' | 'completed' | 'cancelled' | 'interrupted'; totalBytes: number; receivedBytes: number; startedAt: number; updatedAt: number }
export interface PermissionRequest { id: string; permission: string; origin: string }
export interface FindResult { activeMatchOrdinal: number; matches: number }
export interface BrowserState { spaces: Space[]; tabs: BrowserTab[]; archivedTabs: BrowserTab[]; folders: Folder[]; history: HistoryEntry[]; downloads: DownloadEntry[]; permissionRequest?: PermissionRequest; findResult?: FindResult; activeSpaceId: string; activeTabId?: string; splitTabId?: string; focusedTabId?: string; canGoBack: boolean; canGoForward: boolean; loading: boolean; zoomFactor: number; miniPlayerEnabled: boolean; miniPlayerTabId?: string }
export interface NorthstarAPI {
  onNewTab(callback: (data: PaletteData | null) => void): () => void;
  finishNewTab(action?: PaletteAction): void;
  onPaletteCommand(callback: (command: PaletteCommand) => void): () => void;
  getState(): Promise<BrowserState>;
  createTab(input?: string): Promise<void>; selectTab(id: string): Promise<void>; closeTab(id: string): Promise<void>; togglePin(id: string): Promise<void>;
  toggleFavorite(id: string): Promise<void>;
  createFolder(name: string, parentId?: string): Promise<void>;
  moveTab(id: string, folderId: string | null, beforeTabId?: string): Promise<void>;
  archiveTab(id: string): Promise<void>;
  restoreTab(id: string): Promise<void>;
  openSplit(id: string): Promise<void>;
  closeSplit(): Promise<void>;
  renameFolder(id: string, name: string): Promise<void>;
  deleteFolder(id: string): Promise<void>;
  findInPage(text: string, findNext?: boolean, forward?: boolean): Promise<void>;
  stopFind(): Promise<void>;
  setZoom(direction: 'in' | 'out' | 'reset'): Promise<void>;
  toggleMiniPlayer(): Promise<boolean>;
  respondPermission(id: string, allow: boolean): Promise<void>;
  revealDownload(path: string): Promise<void>;
  showSpaceActions(id: string): void;
  saveSpaceTheme(id: string, theme: SpaceTheme): Promise<void>;
  onEditSpaceTheme(callback: (space: Space) => void): () => void;
  createSpace(name: string): Promise<void>; selectSpace(id: string): Promise<void>; navigate(input: string): Promise<void>;
  importArc(): Promise<{ canceled: boolean; spaces: number; folders: number; tabs: number }>;
  goBack(): Promise<void>; goForward(): Promise<void>; reload(): Promise<void>;
  setContentBounds(bounds: { x: number; y: number; width: number; height: number }): void;
  setSidebarCollapsed(collapsed: boolean): void;
  onSidebarPeek(callback: (peeking: boolean, slide: boolean) => void): () => void;
  syncSidebarUi(ui: SidebarUi): void;
  onSidebarUi(callback: (ui: SidebarUi) => void): () => void;
  sendSidebarRequest(request: SidebarRequest): void;
  onSidebarRequest(callback: (request: SidebarRequest) => void): () => void;
  focusPage(): void;
  setOverlayOpen(open: boolean): void;
  onState(callback: (state: BrowserState) => void): () => void; onFocusCommandBar(callback: (address: string) => void): () => void;
  onFocusFind(callback: () => void): () => void;
}

declare global { interface Window { northstar: NorthstarAPI } }
