import type { CredentialImportSource, CredentialPrompt } from './credentials';
import type { SpaceTheme } from './space-theme';

export interface Space {
  theme?: SpaceTheme;
  id: string;
  name: string;
  color: string;
  position: number;
}

export interface BrowserTab {
  id: string;
  spaceId: string;
  title: string;
  url: string;
  favicon?: string;
  pinned: boolean;
  favorite: boolean;
  folderId?: string;
  position: number;
  createdAt: number;
  lastActiveAt: number;
  archived: boolean;
}

export interface Folder {
  id: string;
  spaceId: string;
  name: string;
  parentId?: string;
  pinned: boolean;
  position: number;
  createdAt: number;
}

export interface HistoryEntry {
  id: number;
  tabId?: string;
  url: string;
  title: string;
  visitedAt: number;
}

export interface DownloadEntry {
  id: string;
  url: string;
  filename: string;
  path?: string;
  state: 'progressing' | 'completed' | 'cancelled' | 'interrupted';
  totalBytes: number;
  receivedBytes: number;
  startedAt: number;
  updatedAt: number;
}

export type MediaType = 'audio' | 'video';
export interface SavedMediaPermission { origin: string; device: MediaType }
export type PermissionAnswer = boolean | 'always';

export interface PermissionRequest {
  id: string;
  permission: string;
  origin: string;
  mediaTypes?: MediaType[];
  forPage?: boolean;
}

export interface FindResult {
  activeMatchOrdinal: number;
  matches: number;
}

export interface BrowserState {
  spaces: Space[];
  tabs: BrowserTab[];
  archivedTabs: BrowserTab[];
  folders: Folder[];
  history: HistoryEntry[];
  downloads: DownloadEntry[];
  permissionRequest?: PermissionRequest;
  credentialPrompt?: CredentialPrompt;
  /** Browser profiles Havril offers, once, to import passwords from. */
  importOffer?: CredentialImportSource[];
  findResult?: FindResult;
  activeSpaceId: string;
  activeTabId?: string;
  splitTabId?: string;
  focusedTabId?: string;
  canGoBack: boolean;
  canGoForward: boolean;
  loading: boolean;
  zoomFactor: number;
  adBlock: { enabled: boolean; host: string; active: boolean; blocked: number };
  miniPlayerEnabled: boolean;
  miniPlayerTabId?: string;
}
