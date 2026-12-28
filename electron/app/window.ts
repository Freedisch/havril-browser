import { app, BrowserWindow, nativeTheme } from 'electron';
import { createOverlay, loadRenderer } from '../browser/shell';
import { SHELL_PRELOAD } from '../paths';
import type { Services } from './services';

/** Optional steps around restoring the last session. Only the capture harness uses them. */
export interface StartupHooks {
  beforeRestore?(): void | Promise<void>;
  afterRestore?(): void;
}

export async function createWindow(services: Services, hooks: StartupHooks = {}) {
  const { db, shell, tabs, palette, sidebar, shortcuts, miniPlayer, permissions, credentialPrompts, appearance, publishState } = services;
  const window = new BrowserWindow({
    width: 1440, height: 920, minWidth: 900, minHeight: 620, show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#141417' : '#f3f3f5',
    titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 },
    webPreferences: { preload: SHELL_PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  shell.window = window;
  window.webContents.on('did-fail-load', (_event, code, description) => console.error('Renderer load failed', code, description));
  window.webContents.on('render-process-gone', (_event, details) => console.error('Renderer exited', details));
  window.webContents.on('console-message', (details) => console.log(`[renderer:${details.level}] ${details.message}`));
  window.once('ready-to-show', () => { window.show(); window.focus(); app.focus({ steal: true }); });
  const paletteOverlay = createOverlay('new-tab', shortcuts.handle);
  shell.palette = paletteOverlay.view;
  const sidebarOverlay = createOverlay('sidebar', shortcuts.handle);
  shell.sidebar = sidebarOverlay.view;
  await loadRenderer(window.webContents);
  await services.sessions.initialize(window.webContents);
  window.show();
  window.focus();
  window.moveTop();
  app.focus({ steal: true });
  window.on('resize', () => {
    if (tabs.pageFullscreen || tabs.preview.current) tabs.layout();
    palette.relayout();
    sidebar.relayout();
    publishState();
  });
  window.on('leave-full-screen', () => tabs.exitFullscreen());
  miniPlayer.watch(window);
  window.on('blur', () => permissions.windowBlurred());
  // A preview's own controls include the answer to its page's question.
  shell.palette.webContents.on('focus', () => { if (!tabs.preview.current) permissions.denyPending(); });
  window.on('closed', () => {
    sidebar.reset();
    miniPlayer.stopWatching();
    permissions.denyPending();
    credentialPrompts.cancel();
    tabs.detach();
    palette.reset();
    for (const { webContents } of [shell.palette, shell.sidebar]) if (!webContents.isDestroyed()) webContents.close();
    tabs.closeAll();
  });
  window.webContents.on('before-input-event', shortcuts.handle);
  window.webContents.on('before-mouse-event', sidebar.watchEdge);
  await Promise.all([paletteOverlay.ready, sidebarOverlay.ready]);

  // Restore the last session: its Space, its tab and the tab beside it in split view.
  const rememberedSpace = db.getPreference('activeSpaceId');
  tabs.restoreSpace(db.listSpaces().some((space) => space.id === rememberedSpace) ? rememberedSpace! : db.listSpaces()[0].id);
  appearance.apply();
  await hooks.beforeRestore?.();
  const rememberedTab = db.getPreference('activeTabId');
  const tab = db.listTabs().find((candidate) => candidate.id === rememberedTab && candidate.spaceId === tabs.activeSpaceId)
    ?? db.listTabs().find((candidate) => candidate.spaceId === tabs.activeSpaceId);
  tab ? tabs.show(tab.id) : tabs.create();
  const rememberedSplit = db.getPreference('splitTabId');
  if (rememberedSplit && rememberedSplit !== tabs.activeTabId && db.listTabs().some((candidate) => candidate.id === rememberedSplit && candidate.spaceId === tabs.activeSpaceId)) {
    tabs.openSplit(rememberedSplit);
  }
  hooks.afterRestore?.();
}
