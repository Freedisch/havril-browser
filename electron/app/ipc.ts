import { ipcMain, shell as desktop } from 'electron';
import type { ContentBounds, ZoomDirection } from '../../shared/api';
import type { SidebarRequest, SidebarUi } from '../../shared/sidebar-peek';
import type { SpaceTheme } from '../../shared/space-theme';
import type { PaletteAction } from '../../shared/tab-palette';
import { NEW_TAB_URL, normalizeInput } from '../browser/new-tab-page';
import { importArcSidebar } from '../features/arc-import/import-dialog';
import type { Services } from './services';

/**
 * Every message the renderers can send. The preload (electron/preload/preload.ts) names the same channels.
 * Messages from web pages come only from electron/preload/page-preload.ts.
 */
export function registerIpc({ db, shell, tabs, palette, sidebar, zoom, miniPlayer, permissions, spaces, browserState, publishState }: Services) {
  // ---- From web pages ----
  ipcMain.on('browser:picture-in-picture-state', (event, active: unknown) => {
    if (typeof active !== 'boolean') return;
    const tabId = tabs.tabIdFor(event.sender.id);
    if (tabId) miniPlayer.pictureInPictureChanged(tabId, active);
  });
  ipcMain.on('browser:start-page-submit', (event, text: string) => {
    if (event.senderFrame !== event.sender.mainFrame || event.sender.getURL() !== NEW_TAB_URL || typeof text !== 'string' || !text.trim()) return;
    if (!tabs.tabIdFor(event.sender.id)) return;
    void event.sender.loadURL(normalizeInput(text)).catch(() => undefined);
  });

  // ---- The new-tab palette ----
  ipcMain.handle('browser:get-state', () => browserState());
  ipcMain.handle('browser:create-tab', (_event, input?: string) => input === undefined ? palette.show() : tabs.create(input));
  ipcMain.on('browser:palette-ready', event => {
    if (palette.owns(event.sender) && palette.isOpen) palette.sendData();
  });
  ipcMain.on('browser:finish-new-tab', (event, action?: PaletteAction) => {
    if (palette.owns(event.sender) && palette.isOpen) palette.finish(action);
  });

  // ---- Tabs and folders ----
  ipcMain.handle('browser:select-tab', (_event, id: string) => tabs.show(id));
  ipcMain.handle('browser:close-tab', (_event, id: string) => tabs.close(id));
  ipcMain.handle('browser:toggle-pin', (_event, id: string) => {
    const tab = db.listTabs().find((candidate) => candidate.id === id);
    if (tab) db.updateTab(id, { pinned: !tab.pinned });
    publishState();
  });
  ipcMain.handle('browser:toggle-favorite', (_event, id: string) => {
    const tab = db.listTabs().find((candidate) => candidate.id === id);
    if (tab) db.updateTab(id, { favorite: !tab.favorite });
    publishState();
  });
  ipcMain.handle('browser:create-folder', (_event, name: string, parentId?: string) => {
    db.createFolder(tabs.activeSpaceId, name.trim() || 'New Folder', parentId);
    publishState();
  });
  ipcMain.handle('browser:move-tab', (_event, id: string, folderId: string | null, beforeTabId?: string) => {
    db.moveTab(id, folderId, beforeTabId);
    publishState();
  });
  ipcMain.handle('browser:rename-folder', (_event, id: string, name: string) => {
    const folder = db.listFolders().find((candidate) => candidate.id === id);
    if (folder && name.trim()) db.renameFolder(id, name.trim());
    publishState();
  });
  ipcMain.handle('browser:delete-folder', (_event, id: string) => {
    db.deleteFolder(id);
    publishState();
  });
  ipcMain.handle('browser:archive-tab', (_event, id: string) => tabs.archive(id));
  ipcMain.handle('browser:restore-tab', (_event, id: string) => tabs.restore(id));
  ipcMain.handle('browser:open-split', (_event, id: string) => tabs.openSplit(id));
  ipcMain.handle('browser:close-split', () => tabs.closeSplit());

  // ---- Spaces ----
  ipcMain.on('browser:space-actions', (event, id: string) => {
    if (shell.window.isDestroyed() || (event.sender !== shell.window.webContents && !sidebar.owns(event.sender))) return;
    spaces.showActions(id);
  });
  ipcMain.handle('browser:create-space', (_event, name: string) => spaces.create(name));
  ipcMain.handle('browser:import-arc', async () => {
    const imported = await importArcSidebar(shell.window, db);
    if (!imported.canceled) publishState();
    return imported;
  });
  ipcMain.handle('browser:select-space', (_event, id: string) => spaces.select(id));
  ipcMain.handle('browser:save-space-theme', (event, id: string, theme: SpaceTheme) => {
    if (event.sender !== shell.window.webContents) throw new Error('Invalid theme editor');
    spaces.saveTheme(id, theme);
  });

  // ---- The focused page ----
  ipcMain.handle('browser:navigate', (_event, input: string) => tabs.navigate(input));
  ipcMain.handle('browser:go-back', () => tabs.goBack());
  ipcMain.handle('browser:go-forward', () => tabs.goForward());
  ipcMain.handle('browser:reload', () => tabs.reload());
  ipcMain.handle('browser:find-in-page', (_event, text: string, findNext = false, forward = true) => tabs.find(text, findNext, forward));
  ipcMain.handle('browser:stop-find', () => tabs.stopFind());
  ipcMain.handle('browser:set-zoom', (_event, direction: ZoomDirection) => zoom.change(direction));

  // ---- Mini-player, permissions, downloads ----
  ipcMain.handle('browser:toggle-mini-player', () => miniPlayer.toggle());
  ipcMain.handle('browser:respond-permission', (_event, id: string, allow: boolean) => permissions.respond(id, allow));
  ipcMain.handle('browser:reveal-download', (_event, path: string) => {
    const allowed = db.listDownloads().some((download) => download.path === path && download.state === 'completed');
    if (allowed) desktop.showItemInFolder(path);
  });

  // ---- Shell layout and the sidebar ----
  ipcMain.on('browser:set-content-bounds', (_event, next: ContentBounds) => tabs.setContentBounds(next));
  ipcMain.on('browser:set-sidebar-collapsed', (_event, collapsed: boolean) => sidebar.setCollapsed(collapsed));
  ipcMain.on('browser:sidebar-ui', (event, ui: SidebarUi) => {
    const other = sidebar.owns(event.sender) ? shell.window.webContents : shell.sidebar.webContents;
    other.send('browser:sidebar-ui', ui);
  });
  ipcMain.on('browser:sidebar-request', (_event, request: SidebarRequest) => shell.window.webContents.send('browser:sidebar-request', request));
  ipcMain.on('browser:focus-page', () => tabs.focusPage());
  ipcMain.on('browser:set-overlay-open', (_event, open: boolean) => {
    tabs.setOverlayOpen(open);
    if (tabs.overlayOpen) sidebar.close();
    if (tabs.overlayOpen) shell.window.webContents.focus();
    else tabs.focusedView()?.webContents.focus();
  });
}
