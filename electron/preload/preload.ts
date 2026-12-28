// Sandboxed preloads can only load Electron's own modules, so every other import here must be `import type`.
import { contextBridge, ipcRenderer } from 'electron';
import type { NorthstarAPI } from '../../shared/api';
import type { PreviewData } from '../../shared/link-preview';
import type { BrowserImportReport, CredentialAnswer, CredentialSettings } from '../../shared/credentials';
import type { PaletteAction, PaletteData, ShellCommand } from '../../shared/tab-palette';
import type { SidebarRequest, SidebarUi } from '../../shared/sidebar-peek';
import type { SpaceTheme } from '../../shared/space-theme';
import type { BrowserState, Space } from '../../shared/types';

const api: NorthstarAPI = {
  onPreview: callback => {
    const handler = (_event: Electron.IpcRendererEvent, data: PreviewData | null) => callback(data);
    ipcRenderer.on('browser:preview', handler);
    ipcRenderer.send('browser:preview-ready');
    return () => ipcRenderer.removeListener('browser:preview', handler);
  },
  previewAction: action => ipcRenderer.send('browser:preview-action', action),
  onNewTab: (callback: (data: PaletteData | null) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, data: PaletteData | null) => callback(data);
    ipcRenderer.on('browser:new-tab', handler);
    ipcRenderer.send('browser:palette-ready');
    return () => ipcRenderer.removeListener('browser:new-tab', handler);
  },
  finishNewTab: (action?: PaletteAction) => ipcRenderer.send('browser:finish-new-tab', action),
  onPaletteCommand: (callback: (command: ShellCommand) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, command: ShellCommand) => callback(command);
    ipcRenderer.on('browser:palette-command', handler);
    return () => ipcRenderer.removeListener('browser:palette-command', handler);
  },
  getState: (): Promise<BrowserState> => ipcRenderer.invoke('browser:get-state'),
  createTab: (input?: string) => ipcRenderer.invoke('browser:create-tab', input),
  selectTab: (id: string) => ipcRenderer.invoke('browser:select-tab', id),
  closeTab: (id: string) => ipcRenderer.invoke('browser:close-tab', id),
  togglePin: (id: string) => ipcRenderer.invoke('browser:toggle-pin', id),
  toggleFavorite: (id: string) => ipcRenderer.invoke('browser:toggle-favorite', id),
  createFolder: (name: string, parentId?: string) => ipcRenderer.invoke('browser:create-folder', name, parentId),
  moveTab: (id: string, folderId: string | null, beforeTabId?: string) => ipcRenderer.invoke('browser:move-tab', id, folderId, beforeTabId),
  renameFolder: (id: string, name: string) => ipcRenderer.invoke('browser:rename-folder', id, name),
  deleteFolder: (id: string) => ipcRenderer.invoke('browser:delete-folder', id),
  archiveTab: (id: string) => ipcRenderer.invoke('browser:archive-tab', id),
  restoreTab: (id: string) => ipcRenderer.invoke('browser:restore-tab', id),
  openSplit: (id: string) => ipcRenderer.invoke('browser:open-split', id),
  closeSplit: () => ipcRenderer.invoke('browser:close-split'),
  showSpaceActions: (id: string) => ipcRenderer.send('browser:space-actions', id),
  saveSpaceTheme: (id: string, theme: SpaceTheme) => ipcRenderer.invoke('browser:save-space-theme', id, theme),
  onEditSpaceTheme: (callback: (space: Space) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, space: Space) => callback(space);
    ipcRenderer.on('browser:edit-space-theme', handler);
    return () => ipcRenderer.removeListener('browser:edit-space-theme', handler);
  },
  createSpace: (name: string) => ipcRenderer.invoke('browser:create-space', name),
  importArc: () => ipcRenderer.invoke('browser:import-arc'),
  selectSpace: (id: string) => ipcRenderer.invoke('browser:select-space', id),
  navigate: (input: string) => ipcRenderer.invoke('browser:navigate', input),
  goBack: () => ipcRenderer.invoke('browser:go-back'),
  goForward: () => ipcRenderer.invoke('browser:go-forward'),
  reload: () => ipcRenderer.invoke('browser:reload'),
  findInPage: (text: string, findNext = false, forward = true) => ipcRenderer.invoke('browser:find-in-page', text, findNext, forward),
  stopFind: () => ipcRenderer.invoke('browser:stop-find'),
  setZoom: (direction: 'in' | 'out' | 'reset') => ipcRenderer.invoke('browser:set-zoom', direction),
  toggleMiniPlayer: (): Promise<boolean> => ipcRenderer.invoke('browser:toggle-mini-player'),
  setAdBlockEnabled: enabled => ipcRenderer.invoke('adblock:set-enabled', enabled),
  toggleSiteBlocking: host => ipcRenderer.invoke('adblock:toggle-site', host),
  respondPermission: (id, answer) => ipcRenderer.invoke('browser:respond-permission', id, answer),
  mediaPermissions: () => ipcRenderer.invoke('browser:media-permissions'),
  removeMediaPermission: (origin, device) => ipcRenderer.invoke('browser:remove-media-permission', origin, device),
  revealDownload: (path: string) => ipcRenderer.invoke('browser:reveal-download', path),
  respondCredentialPrompt: (id: string, answer: CredentialAnswer) => ipcRenderer.invoke('vault:respond-prompt', id, answer),
  listCredentials: () => ipcRenderer.invoke('vault:list'),
  revealPassword: (id: string) => ipcRenderer.invoke('vault:reveal', id),
  copyCredential: (id: string, field: 'username' | 'password') => ipcRenderer.invoke('vault:copy', id, field),
  updateLogin: (id: string, changes: { username?: string; password?: string }) => ipcRenderer.invoke('vault:update-login', id, changes),
  deleteLogin: (id: string) => ipcRenderer.invoke('vault:delete-login', id),
  deletePasskey: (id: string) => ipcRenderer.invoke('vault:delete-passkey', id),
  allowSaving: (origin: string) => ipcRenderer.invoke('vault:allow-saving', origin),
  credentialImportSources: () => ipcRenderer.invoke('vault:import-sources'),
  importCredentials: (sourceId?: string) => ipcRenderer.invoke('vault:import', sourceId),
  onCredentialsChanged: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('vault:changed', handler);
    return () => ipcRenderer.removeListener('vault:changed', handler);
  },
  openSettings: () => ipcRenderer.send('browser:open-settings'),
  credentialSettings: () => ipcRenderer.invoke('vault:settings'),
  updateCredentialSettings: (changes: Partial<CredentialSettings>) => ipcRenderer.invoke('vault:update-settings', changes),
  importFromBrowsers: () => ipcRenderer.invoke('vault:import-browsers'),
  answerImportOffer: (action: 'import' | 'choose' | 'dismiss') => ipcRenderer.invoke('vault:answer-import-offer', action),
  onBrowsersImported: (callback: (report: BrowserImportReport) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, report: BrowserImportReport) => callback(report);
    ipcRenderer.on('vault:browsers-imported', handler);
    return () => ipcRenderer.removeListener('vault:browsers-imported', handler);
  },
  setContentBounds: (bounds: { x: number; y: number; width: number; height: number }) => ipcRenderer.send('browser:set-content-bounds', bounds),
  setSidebarCollapsed: (collapsed: boolean) => ipcRenderer.send('browser:set-sidebar-collapsed', collapsed),
  onSidebarPeek: (callback: (peeking: boolean, slide: boolean) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, peeking: boolean, slide: boolean) => callback(peeking, slide);
    ipcRenderer.on('browser:sidebar-peek', handler);
    return () => ipcRenderer.removeListener('browser:sidebar-peek', handler);
  },
  syncSidebarUi: (ui: SidebarUi) => ipcRenderer.send('browser:sidebar-ui', ui),
  onSidebarUi: (callback: (ui: SidebarUi) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, ui: SidebarUi) => callback(ui);
    ipcRenderer.on('browser:sidebar-ui', handler);
    return () => ipcRenderer.removeListener('browser:sidebar-ui', handler);
  },
  sendSidebarRequest: (request: SidebarRequest) => ipcRenderer.send('browser:sidebar-request', request),
  onSidebarRequest: (callback: (request: SidebarRequest) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, request: SidebarRequest) => callback(request);
    ipcRenderer.on('browser:sidebar-request', handler);
    return () => ipcRenderer.removeListener('browser:sidebar-request', handler);
  },
  focusPage: () => ipcRenderer.send('browser:focus-page'),
  setOverlayOpen: (open: boolean) => ipcRenderer.send('browser:set-overlay-open', open),
  onState: (callback: (state: BrowserState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: BrowserState) => callback(state);
    ipcRenderer.on('browser:state', handler);
    return () => ipcRenderer.removeListener('browser:state', handler);
  },
  onFocusCommandBar: (callback: (address: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, address: string) => callback(address);
    ipcRenderer.on('browser:focus-command-bar', handler);
    return () => ipcRenderer.removeListener('browser:focus-command-bar', handler);
  },
  onFocusFind: (callback: () => void) => {
    const handler = () => callback();
    ipcRenderer.on('browser:focus-find', handler);
    return () => ipcRenderer.removeListener('browser:focus-find', handler);
  }
};

contextBridge.exposeInMainWorld('northstar', api);
