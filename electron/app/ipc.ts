import { ipcMain, session, shell as desktop, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { ContentBounds, ZoomDirection } from '../../shared/api';
import type { CredentialAnswer } from '../../shared/credentials';
import type { SidebarRequest, SidebarUi } from '../../shared/sidebar-peek';
import type { SpaceTheme } from '../../shared/space-theme';
import type { PaletteAction } from '../../shared/tab-palette';
import type { MediaType, PermissionAnswer } from '../../shared/types';
import { NEW_TAB_URL, normalizeInput } from '../browser/new-tab-page';
import { spacePartition } from '../browser/sessions';
import { importArcSidebar } from '../features/arc-import/import-dialog';
import type { Services } from './services';

/**
 * Every message the renderers can send. The preload (electron/preload/preload.ts) names the same channels.
 * Messages from web pages come only from the sandboxed page and ad blocker preloads.
 */
export function registerIpc({
  db, shell, tabs, palette, sidebar, zoom, miniPlayer, permissions, credentialPrompts, credentialSettings, credentialSettingsView, passkeys, passwords,
  credentials, browserImports, credentialsChanged, openSettings, spaces, browserState, publishState, adBlocker
}: Services) {
  /** The frame that sent a message, if it is part of a tab's page. Page frames reach only the channels marked below. */
  const pageFrame = (event: IpcMainEvent | IpcMainInvokeEvent) => {
    const frame = event.senderFrame;
    return frame && !frame.detached && tabs.tabIdFor(event.sender.id) ? frame : undefined;
  };
  /** Whether a message comes from Havril's own window or its peeking sidebar. */
  const isShell = (event: IpcMainEvent | IpcMainInvokeEvent) => !shell.window.isDestroyed()
    && (event.sender === shell.window.webContents || sidebar.owns(event.sender)) && event.senderFrame === event.sender.mainFrame;
  /** Whether a message comes from the controls around an open link preview. */
  const isPreview = (event: IpcMainEvent | IpcMainInvokeEvent) => !!tabs.preview.current
    && palette.owns(event.sender) && event.senderFrame === event.sender.mainFrame;
  /** Credentials and settings are managed only from there. */
  const fromShell = (event: IpcMainEvent | IpcMainInvokeEvent) => {
    if (!isShell(event)) throw new Error('Not allowed');
  };

  // ---- From web pages ----
  ipcMain.on('adblock:enabled', event => {
    event.returnValue = Boolean(pageFrame(event) && adBlocker.enabledFor(event.sender));
  });
  ipcMain.handle('adblock:styles', (event, tokens?: { ids: string[]; classes: string[] }) => {
    const frame = pageFrame(event);
    if (!frame) return;
    const valid = (values: unknown) => Array.isArray(values) && values.length <= 1500
      && values.every(value => typeof value === 'string' && value.length <= 100);
    if (tokens && (!valid(tokens.ids) || !valid(tokens.classes))) return;
    return adBlocker.styles(event.sender, frame.url, tokens);
  });
  ipcMain.on('browser:picture-in-picture-state', (event, active: unknown) => {
    if (typeof active !== 'boolean') return;
    const tabId = tabs.tabIdFor(event.sender.id);
    if (tabId) miniPlayer.pictureInPictureChanged(tabId, active);
  });
  ipcMain.on('browser:page-swipe', (event, deltaX: unknown, deltaY: unknown, elapsed: unknown) => {
    if (!pageFrame(event) || !Number.isFinite(deltaX) || !Number.isFinite(deltaY)) return;
    tabs.swipe(event.sender, deltaX as number, deltaY as number, Number.isFinite(elapsed) && (elapsed as number) >= 0 ? elapsed as number : undefined);
  });
  // Passwords: the menu under sign-in fields, filling, and offers to save. The frame's own origin decides what it gets.
  ipcMain.handle('vault:suggestions', (event) => {
    const frame = pageFrame(event);
    return frame ? passwords.suggestions(frame) : { logins: [], passkeys: [] };
  });
  ipcMain.handle('vault:fill', (event, id: unknown) => {
    const frame = pageFrame(event);
    return frame ? passwords.fill(frame, id) : undefined;
  });
  ipcMain.on('vault:username', (event, username: unknown) => {
    const frame = pageFrame(event);
    if (frame) passwords.rememberUsername(event.sender, frame, username);
  });
  ipcMain.on('vault:submitted', (event, username: unknown, password: unknown) => {
    const frame = pageFrame(event);
    if (frame) void passwords.submitted(event.sender, frame, username, password).catch((error) => console.error('Saving a password failed', error));
  });
  ipcMain.on('vault:manage', (event) => {
    if (!pageFrame(event) || shell.window.isDestroyed()) return;
    tabs.keepPreview(); // The Passwords panel is in the sidebar, which a preview covers.
    shell.window.webContents.send('browser:palette-command', 'passwords');
  });
  // Passkeys, from the WebAuthn shim the page preload installs.
  ipcMain.handle('passkey:available', (event) => {
    const frame = pageFrame(event);
    return frame ? passkeys.userVerifying(frame) : false;
  });
  ipcMain.handle('passkey:create', (event, token: unknown, request: unknown) => {
    const frame = pageFrame(event);
    return frame && typeof token === 'string' ? passkeys.create(event.sender, frame, token, request) : { kind: 'native' };
  });
  ipcMain.handle('passkey:get', (event, token: unknown, request: unknown, conditional: unknown) => {
    const frame = pageFrame(event);
    return frame && typeof token === 'string' ? passkeys.get(event.sender, frame, token, request, conditional === true) : { kind: 'native' };
  });
  ipcMain.on('passkey:abort', (event, token: unknown) => {
    const frame = pageFrame(event);
    if (frame && typeof token === 'string') passkeys.abort(frame, token);
  });
  ipcMain.handle('passkey:choose', (event, credentialId: unknown) => {
    const frame = pageFrame(event);
    if (frame && typeof credentialId === 'string') return passkeys.chooseConditional(frame, credentialId);
  });
  ipcMain.on('browser:start-page-submit', (event, text: string) => {
    if (event.senderFrame !== event.sender.mainFrame || event.sender.getURL() !== NEW_TAB_URL || typeof text !== 'string' || !text.trim()) return;
    if (!tabs.tabIdFor(event.sender.id)) return;
    void event.sender.loadURL(normalizeInput(text)).catch(() => undefined);
  });

  // ---- The link preview and new-tab palette share a trusted renderer. Web pages cannot control it. ----
  ipcMain.on('browser:preview-ready', event => {
    if (palette.owns(event.sender)) tabs.preview.sendData();
  });
  ipcMain.on('browser:preview-action', (event, action: unknown) => {
    if (!isPreview(event)) return;
    if (action === 'close') tabs.closePreview();
    if (action === 'keep') tabs.keepPreview();
    if (action === 'back') tabs.goBack();
  });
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
  ipcMain.handle('browser:respond-permission', (event, id: string, answer: PermissionAnswer) => {
    const preview = isPreview(event);
    if (!preview) fromShell(event);
    // The click in the sidebar moved focus off the page. A call may request its other device immediately.
    if (preview || (permissions.current?.id === id && permissions.current.permission === 'media')) tabs.focusPage();
    return permissions.respond(id, answer);
  });
  ipcMain.handle('browser:media-permissions', event => {
    fromShell(event);
    return permissions.savedMedia.list(spacePartition(tabs.activeSpaceId));
  });
  ipcMain.handle('browser:remove-media-permission', (event, origin: string, device: MediaType) => {
    fromShell(event);
    const partition = spacePartition(tabs.activeSpaceId);
    if (permissions.savedMedia.has(partition, origin, device)) {
      permissions.savedMedia.remove(partition, origin, device);
      const space = session.fromPartition(partition);
      for (const { webContents } of tabs.pages()) {
        if (!webContents.isDestroyed() && webContents.session === space && URL.parse(webContents.getURL())?.origin === origin) {
          webContents.send('browser:media-permission', [device], 'prompt');
        }
      }
    }
    return permissions.savedMedia.list(partition);
  });
  ipcMain.handle('vault:respond-prompt', (event, id: string, answer: CredentialAnswer) => {
    fromShell(event);
    credentialPrompts.respond(id, answer);
  });

  // ---- The Passwords panel ----
  ipcMain.handle('vault:list', (event) => { fromShell(event); return credentials.list(); });
  ipcMain.handle('vault:reveal', async (event, id: string) => { fromShell(event); return (await credentials.reveal(String(id))) ?? null; });
  ipcMain.handle('vault:copy', (event, id: string, field: unknown) => {
    fromShell(event);
    return credentials.copy(String(id), field === 'password' ? 'password' : 'username');
  });
  ipcMain.handle('vault:update-login', (event, id: string, changes: { username?: unknown; password?: unknown }) => {
    fromShell(event);
    return credentials.update(String(id), changes ?? {});
  });
  ipcMain.handle('vault:delete-login', (event, id: string) => { fromShell(event); credentials.deleteLogin(String(id)); });
  ipcMain.handle('vault:delete-passkey', (event, id: string) => { fromShell(event); credentials.deletePasskey(String(id)); });
  ipcMain.handle('vault:allow-saving', (event, origin: string) => { fromShell(event); credentials.allowSaving(String(origin)); });

  // ---- Settings ----
  ipcMain.handle('adblock:set-enabled', (event, enabled: unknown) => {
    fromShell(event);
    if (typeof enabled === 'boolean') adBlocker.setEnabled(enabled);
  });
  ipcMain.handle('adblock:toggle-site', (event, host: unknown) => {
    fromShell(event);
    const page = tabs.focusedView()?.webContents;
    if (page && typeof host === 'string') return adBlocker.toggleSite(page, host);
  });
  ipcMain.on('browser:open-settings', (event) => { if (isShell(event)) openSettings(); });
  ipcMain.handle('vault:settings', (event) => { fromShell(event); return credentialSettingsView(); });
  ipcMain.handle('vault:update-settings', (event, changes: unknown) => {
    fromShell(event);
    credentialSettings.update(changes);
    credentialsChanged();
    return credentialSettingsView();
  });
  ipcMain.handle('vault:import-browsers', (event) => { fromShell(event); return browserImports.run(); });
  ipcMain.handle('vault:answer-import-offer', (event, action: unknown) => {
    fromShell(event);
    if (action === 'import' || action === 'choose' || action === 'dismiss') return browserImports.answerOffer(action);
  });
  ipcMain.handle('vault:import-sources', (event) => { fromShell(event); return credentials.sources(); });
  ipcMain.handle('vault:import', (event, sourceId?: string) => {
    fromShell(event);
    return credentials.import(typeof sourceId === 'string' ? sourceId : undefined);
  });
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
    if (tabs.overlayOpen) {
      permissions.denyPending();
      sidebar.close();
      shell.window.webContents.focus();
    } else tabs.focusedView()?.webContents.focus();
  });
}
