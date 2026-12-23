import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, screen, session, shell, WebContentsView, type WebFrameMain } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { BrowserDatabase } from './database';
import { parseArcSidebar } from './arc-importer';
import {
  ENTER_VIDEO_PICTURE_IN_PICTURE_SCRIPT,
  EXIT_VIDEO_PICTURE_IN_PICTURE_SCRIPT,
  INSPECT_VIDEO_SCRIPT,
  MINI_PLAYER_ENABLED_PREFERENCE,
  parseMiniPlayerEnabled,
  rankVideoCandidates,
  type VideoCandidateMetrics
} from './mini-player';
import { LEGACY_GLASS_TAB_URL, LEGACY_ROUNDED_TAB_URL } from './legacy-new-tab';
import { PAGE_RADIUS, sidebarWidth, SPLIT_GAP, TOOLBAR_BOTTOM } from './layout';
import { NEW_TAB_URL } from './new-tab';
import { PEEK_CLOSE_DELAY, PEEK_OPEN_DELAY, PEEK_SLIDE_DURATION, pointerHoldsSidebar, type SidebarRequest, type SidebarUi } from './sidebar-peek';
import { spaceColors } from './space-look';
import { defaultTheme } from './space-theme';
import { paletteTabs, type PaletteAction, type PaletteData } from './tab-palette';
import { resolveNavigationInput } from './navigation';
import type { BrowserState, BrowserTab, DownloadEntry, FindResult, PermissionRequest } from './types';

function legacyNewTabURL(name: string) {
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><head><title>New Tab</title><meta name="color-scheme" content="dark"><style>body{margin:0;background:#16151b;color:#eee;font:16px system-ui;display:grid;place-items:center;height:100vh}main{text-align:center}h1{font-size:38px;margin:0 0 10px}p{color:#999}</style></head><body><main><h1>${name}</h1><p>Press ⌘L to go somewhere.</p></main></body></html>`);
}
const legacyNewTabs = new Set([LEGACY_ROUNDED_TAB_URL, LEGACY_GLASS_TAB_URL, legacyNewTabURL('Havril'), legacyNewTabURL('Northstar')]);

let window: BrowserWindow;
let database: BrowserDatabase;
let activeSpaceId = '';
let activeTabId: string | undefined;
let splitTabId: string | undefined;
let focusedTabId: string | undefined;
let activeView: WebContentsView | undefined;
let splitView: WebContentsView | undefined;
let contentBounds = { x: 292, y: 52, width: 900, height: 700 };
let overlayOpen = false;
let sidebarCollapsed = false;
let sidebarPeeking = false;
let sidebarPeekTimer: NodeJS.Timeout | undefined;
let sidebarSlideTimer: NodeJS.Timeout | undefined;
let sidebarView: WebContentsView;
let paletteView: WebContentsView;
let paletteOpen = false;
let pageZoom = 1;
let captureNavigationRequest = '';
const views = new Map<string, WebContentsView>();
const configuredPartitions = new Set<string>();
let findResult: FindResult | undefined;
let pendingPermission: { partition: string; request: PermissionRequest; callback: (allow: boolean) => void } | undefined;
let miniPlayerEnabled = true;
let miniPlayerTabId: string | undefined;
let automaticMiniPlayerTabId: string | undefined;
let pendingAutomaticMiniPlayerRequest: { tabId: string; generation: number } | undefined;
let miniPlayerRequest: Promise<boolean> | undefined;
let miniPlayerRequestTabId: string | undefined;
let miniPlayerRequestGeneration = 0;
let windowBlurTimer: NodeJS.Timeout | undefined;

if (process.env.NORTHSTAR_CAPTURE_PATH) {
  const captureProfile = join(app.getPath('temp'), 'havril-capture-profile');
  app.setPath('userData', captureProfile);
  app.setPath('sessionData', captureProfile);
} else {
  // Reuse an existing installation's database and Chromium partitions in place.
  const appData = app.getPath('appData');
  const currentProfile = app.getPath('userData');
  const hasDatabase = (profile: string) => existsSync(join(profile, 'data', 'northstar.sqlite'));
  if (!app.commandLine.hasSwitch('user-data-dir') && currentProfile === join(appData, 'Havril') && !hasDatabase(currentProfile)) {
    const previousProfile = ['Northstar', 'arc-independent'].map((name) => join(appData, name)).find(hasDatabase);
    if (previousProfile) {
      app.setPath('userData', previousProfile);
      app.setPath('sessionData', previousProfile);
    }
  }
}

function normalizeInput(input: string) {
  return resolveNavigationInput(input) ?? NEW_TAB_URL;
}

function focusedView() {
  return focusedTabId ? views.get(focusedTabId) : activeView;
}

function layoutViews() {
  if (!activeView) return;
  if (!splitView) {
    activeView.setBounds(contentBounds);
    activeView.setBorderRadius(PAGE_RADIUS);
    return;
  }
  const leftWidth = Math.floor((contentBounds.width - SPLIT_GAP) / 2);
  activeView.setBounds({ ...contentBounds, width: leftWidth });
  splitView.setBounds({ x: contentBounds.x + leftWidth + SPLIT_GAP, y: contentBounds.y, width: contentBounds.width - leftWidth - SPLIT_GAP, height: contentBounds.height });
  activeView.setBorderRadius(PAGE_RADIUS);
  splitView.setBorderRadius(PAGE_RADIUS);
}

function layoutSidebarPeek() {
  const [width, height] = window.getContentSize();
  sidebarView.setBounds({ x: 0, y: TOOLBAR_BOTTOM, width: sidebarWidth(width, pageZoom), height: Math.max(1, height - TOOLBAR_BOTTOM) });
}

function openSidebarPeek() {
  sidebarPeeking = true;
  clearTimeout(sidebarSlideTimer);
  layoutSidebarPeek();
  window.contentView.addChildView(sidebarView);
  sidebarView.webContents.send('browser:sidebar-peek', true, true);
}

/** The sidebar slides away unless something is about to take its place. */
function closeSidebarPeek(slide = true) {
  clearInterval(sidebarPeekTimer);
  sidebarPeekTimer = undefined;
  if (!sidebarPeeking) return;
  sidebarPeeking = false;
  if (window.isDestroyed()) return;
  if (sidebarView.webContents.isFocused()) focusedView()?.webContents.focus();
  sidebarView.webContents.send('browser:sidebar-peek', false, slide);
  // Leave time to draw the sidebar gone. Otherwise its last picture flashes when it next opens.
  sidebarSlideTimer = setTimeout(() => {
    if (!window.isDestroyed()) window.contentView.removeChildView(sidebarView);
  }, (slide ? PEEK_SLIDE_DURATION : 0) + 50);
}

/** A page that was just added covers the peeking sidebar. */
function raiseSidebarPeek() {
  if (sidebarPeeking) window.contentView.addChildView(sidebarView);
}

function pointerAtSidebar() {
  return window.isFocused() && pointerHoldsSidebar(screen.getCursorScreenPoint(), window.getContentBounds(), sidebarView.getBounds().width, sidebarPeeking);
}

// Pages are native views that take the pointer from the shell, so both report it here. Once it is at the edge, follow
// it on screen: it can leave the window, or cross between views, without another event.
function watchSidebarEdge(_event: Electron.Event, mouse: Electron.MouseInputEvent) {
  if (!sidebarCollapsed || overlayOpen || sidebarPeekTimer || (mouse.type !== 'mouseMove' && mouse.type !== 'mouseLeave')) return;
  // A move with a button down is a drag, such as selecting text. Electron reports "none" otherwise, which its types omit.
  if (['left', 'middle', 'right'].includes(mouse.button ?? '') || !pointerAtSidebar()) return;
  let changingSince: number | undefined = Date.now();
  sidebarPeekTimer = setInterval(() => {
    if (pointerAtSidebar() === sidebarPeeking) {
      changingSince = undefined;
      if (!sidebarPeeking) closeSidebarPeek();
      return;
    }
    changingSince ??= Date.now();
    if (Date.now() - changingSince < (sidebarPeeking ? PEEK_CLOSE_DELAY : PEEK_OPEN_DELAY)) return;
    changingSince = undefined;
    if (sidebarPeeking) closeSidebarPeek();
    else openSidebarPeek();
  }, 40);
}

function setPageViewsVisible(visible: boolean) {
  activeView?.setVisible(visible);
  splitView?.setVisible(visible);
}

function browserState(): BrowserState {
  const contents = focusedView()?.webContents;
  return {
    spaces: database.listSpaces(), tabs: database.listTabs(), archivedTabs: database.listArchivedTabs(), folders: database.listFolders(),
    history: database.listHistory(), downloads: database.listDownloads(), permissionRequest: pendingPermission?.request, findResult,
    activeSpaceId, activeTabId, splitTabId, focusedTabId,
    canGoBack: contents?.navigationHistory.canGoBack() ?? false,
    canGoForward: contents?.navigationHistory.canGoForward() ?? false,
    loading: contents?.isLoading() ?? false,
    zoomFactor: pageZoom,
    miniPlayerEnabled, miniPlayerTabId
  };
}

function publishState() {
  if (window?.isDestroyed()) return;
  const state = browserState();
  window.webContents.send('browser:state', state);
  sidebarView.webContents.send('browser:state', state);
}

function tabIdForWebContentsId(webContentsId: number) {
  return [...views].find(([, view]) => view.webContents.id === webContentsId)?.[0];
}

function isVideoCandidateMetrics(value: unknown): value is VideoCandidateMetrics {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<VideoCandidateMetrics>;
  return typeof candidate.visibleArea === 'number' && Number.isFinite(candidate.visibleArea) && candidate.visibleArea > 0
    && typeof candidate.width === 'number' && typeof candidate.height === 'number'
    && typeof candidate.audible === 'boolean' && typeof candidate.active === 'boolean';
}

async function rankedVideoFrames(view: WebContentsView) {
  if (view.webContents.isDestroyed()) return [];
  const inspected = await Promise.all(view.webContents.mainFrame.framesInSubtree.map(async (frame) => {
    try {
      const metrics = await frame.executeJavaScript(INSPECT_VIDEO_SCRIPT);
      return isVideoCandidateMetrics(metrics) ? { frame, ...metrics } : undefined;
    } catch {
      return undefined;
    }
  }));
  return rankVideoCandidates(inspected.filter((candidate): candidate is VideoCandidateMetrics & { frame: WebFrameMain } => Boolean(candidate)));
}

function miniPlayerRequestIsCurrent(tabId: string, generation: number) {
  return miniPlayerRequestTabId === tabId && miniPlayerRequestGeneration === generation;
}

function cancelAutomaticMiniPlayerRequest(tabId: string) {
  if (miniPlayerRequestTabId !== tabId) return;
  miniPlayerRequestGeneration += 1;
  miniPlayerRequestTabId = undefined;
  miniPlayerRequest = undefined;
  if (pendingAutomaticMiniPlayerRequest?.tabId === tabId) pendingAutomaticMiniPlayerRequest = undefined;
}

async function performAutomaticMiniPlayerRequest(tabId: string, generation: number) {
  const view = views.get(tabId);
  if (!miniPlayerEnabled || !view || view.webContents.isDestroyed() || miniPlayerTabId) return false;
  const candidates = await rankedVideoFrames(view);
  if (!miniPlayerRequestIsCurrent(tabId, generation)) return false;
  if (candidates.some((candidate) => candidate.active)) {
    miniPlayerTabId = tabId;
    publishState();
    return false;
  }
  pendingAutomaticMiniPlayerRequest = { tabId, generation };
  try {
    for (const candidate of candidates) {
      if (!miniPlayerRequestIsCurrent(tabId, generation) || (miniPlayerTabId && miniPlayerTabId !== tabId)) return false;
      try {
        const entered = await candidate.frame.executeJavaScript(ENTER_VIDEO_PICTURE_IN_PICTURE_SCRIPT, true);
        if (entered === true) {
          if (!miniPlayerRequestIsCurrent(tabId, generation)) {
            try { await candidate.frame.executeJavaScript(EXIT_VIDEO_PICTURE_IN_PICTURE_SCRIPT); } catch { /* Frame navigated. */ }
            return false;
          }
          miniPlayerTabId = tabId;
          automaticMiniPlayerTabId = tabId;
          publishState();
          return true;
        }
      } catch {
        // The frame may navigate between inspection and the PiP request.
      }
    }
    return false;
  } finally {
    if (pendingAutomaticMiniPlayerRequest?.tabId === tabId && pendingAutomaticMiniPlayerRequest.generation === generation) pendingAutomaticMiniPlayerRequest = undefined;
  }
}

function requestAutomaticMiniPlayer(tabId: string | undefined) {
  if (!tabId || !miniPlayerEnabled || miniPlayerTabId) return Promise.resolve(false);
  if (miniPlayerRequest) return miniPlayerRequest;
  const generation = ++miniPlayerRequestGeneration;
  miniPlayerRequestTabId = tabId;
  const request = performAutomaticMiniPlayerRequest(tabId, generation).catch(() => false);
  miniPlayerRequest = request;
  void request.finally(() => {
    if (miniPlayerRequest === request) {
      miniPlayerRequest = undefined;
      miniPlayerRequestTabId = undefined;
    }
  });
  return request;
}

async function requestAutomaticMiniPlayerFromVisibleTabs() {
  const tabIds = [...new Set([focusedTabId, activeTabId, splitTabId].filter((id): id is string => Boolean(id)))];
  for (const tabId of tabIds) {
    if (await requestAutomaticMiniPlayer(tabId)) return true;
  }
  return false;
}

async function exitAutomaticMiniPlayer(tabId: string | undefined) {
  if (!tabId) return false;
  cancelAutomaticMiniPlayerRequest(tabId);
  if (automaticMiniPlayerTabId !== tabId) return false;
  const view = views.get(tabId);
  if (view && !view.webContents.isDestroyed()) {
    await Promise.all(view.webContents.mainFrame.framesInSubtree.map(async (frame) => {
      try { await frame.executeJavaScript(EXIT_VIDEO_PICTURE_IN_PICTURE_SCRIPT); } catch { /* Frame navigated. */ }
    }));
  }
  if (miniPlayerTabId === tabId) miniPlayerTabId = undefined;
  if (automaticMiniPlayerTabId === tabId) automaticMiniPlayerTabId = undefined;
  if (pendingAutomaticMiniPlayerRequest?.tabId === tabId) pendingAutomaticMiniPlayerRequest = undefined;
  publishState();
  return true;
}

function clearMiniPlayerStateForTab(tabId: string) {
  cancelAutomaticMiniPlayerRequest(tabId);
  let changed = false;
  if (miniPlayerTabId === tabId) { miniPlayerTabId = undefined; changed = true; }
  if (automaticMiniPlayerTabId === tabId) { automaticMiniPlayerTabId = undefined; changed = true; }
  if (pendingAutomaticMiniPlayerRequest?.tabId === tabId) pendingAutomaticMiniPlayerRequest = undefined;
  if (changed) publishState();
}

function updateTabFromView(tab: BrowserTab, view: WebContentsView) {
  const url = view.webContents.getURL();
  const title = view.webContents.getTitle() || (url === NEW_TAB_URL ? 'New Tab' : url);
  database.updateTab(tab.id, { url, title });
  database.updateLatestHistoryTitle(tab.id, url, title);
  publishState();
}

function recordVisit(tab: BrowserTab, view: WebContentsView) {
  updateTabFromView(tab, view);
  const url = view.webContents.getURL();
  database.recordHistory(tab.id, url, view.webContents.getTitle() || url);
  publishState();
}

function uniqueDownloadPath(filename: string) {
  const safeName = basename(filename) || 'download';
  const initial = join(app.getPath('downloads'), safeName);
  if (!existsSync(initial)) return initial;
  const extension = extname(safeName);
  const stem = safeName.slice(0, safeName.length - extension.length);
  return join(app.getPath('downloads'), `${stem}-${Date.now()}${extension}`);
}

function configurePartition(partition: string) {
  if (configuredPartitions.has(partition)) return;
  configuredPartitions.add(partition);
  const partitionSession = session.fromPartition(partition);
  partitionSession.on('select-webauthn-account', async (_event, details, callback) => {
    let selectedCredentialId: string | undefined;
    try {
      if (details.accounts.length === 1) {
        selectedCredentialId = details.accounts[0].credentialId;
      } else if (details.accounts.length > 1) {
        const labels = details.accounts.map((account, index) => account.displayName || account.name || `Passkey ${index + 1}`);
        const result = await dialog.showMessageBox(window, {
          type: 'question',
          title: 'Choose a passkey',
          message: `Choose a passkey for ${details.relyingPartyId}`,
          detail: 'Havril receives only the selected credential identifier. Your private key remains in its authenticator.',
          buttons: [...labels, 'Cancel'],
          cancelId: labels.length,
          defaultId: 0,
          noLink: true
        });
        if (result.response < details.accounts.length) selectedCredentialId = details.accounts[result.response].credentialId;
      }
    } finally {
      callback(selectedCredentialId);
    }
  });
  partitionSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
    pendingPermission?.callback(false);
    let origin = details.requestingUrl || webContents.getURL();
    try { origin = new URL(origin).origin; } catch { origin = 'Unknown site'; }
    const request = { id: randomUUID(), permission, origin };
    pendingPermission = { partition, request, callback };
    publishState();
  });
  partitionSession.on('will-download', (_event, item) => {
    const id = randomUUID();
    const startedAt = Date.now();
    const savePath = uniqueDownloadPath(item.getFilename());
    item.setSavePath(savePath);
    const persist = (state: DownloadEntry['state']) => {
      database.upsertDownload({
        id, url: item.getURL(), filename: item.getFilename(), path: item.getSavePath() || savePath, state,
        totalBytes: item.getTotalBytes(), receivedBytes: item.getReceivedBytes(), startedAt, updatedAt: Date.now()
      });
      publishState();
    };
    persist('progressing');
    item.on('updated', (_downloadEvent, state) => persist(state));
    item.once('done', (_downloadEvent, state) => persist(state));
  });
}

// Native page views sit above the shell DOM. The new-tab palette and the peeking sidebar are transparent, trusted
// renderers kept ready to cover them without moving, hiding or reloading them.
function prepareOverlay(name: 'new-tab' | 'sidebar') {
  const view = new WebContentsView({ webPreferences: {
    preload: join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false
  } });
  view.setBackgroundColor('#00000000');
  const contents = view.webContents;
  contents.on('before-input-event', handleShortcut);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  const ready = devUrl ? contents.loadURL(`${devUrl}/#${name}`)
    : contents.loadFile(join(__dirname, '../dist-renderer/index.html'), { hash: name });
  return { view, ready };
}

function sendPaletteData() {
  const data: PaletteData = {
    tabs: paletteTabs(database.listTabs(), activeSpaceId),
    activeTabId, focusedTabId, sidebarWidth: contentBounds.x, theme: activeTheme()
  };
  paletteView.webContents.send('browser:new-tab', data);
}

function layoutPalette() {
  const [width, height] = window.getContentSize();
  paletteView.setBounds({ x: 0, y: 0, width, height });
}

function showPalette() {
  if (overlayOpen || paletteOpen) return;
  paletteOpen = true;
  layoutPalette();
  window.contentView.addChildView(paletteView);
  paletteView.webContents.focus();
  sendPaletteData();
}

function dismissPalette() {
  if (!paletteOpen) return;
  paletteOpen = false;
  window.contentView.removeChildView(paletteView);
  paletteView.webContents.send('browser:new-tab', null);
  focusedView()?.webContents.focus();
}

function finishPalette(action?: PaletteAction) {
  dismissPalette();
  if (!action) return;
  if (action.kind === 'command') {
    window.webContents.send('browser:palette-command', action.command);
    return;
  }
  if (action.kind === 'open') {
    const url = resolveNavigationInput(action.input);
    if (!url) return;
    const tab = database.createTab(activeSpaceId, url);
    if (action.split) openSplit(tab.id);
    else showTab(tab.id);
    return;
  }
  if (action.split) openSplit(action.id);
  else showTab(action.id);
}

function focusAddressBar(address: string) {
  window.webContents.focus();
  window.webContents.send('browser:focus-command-bar', address);
}

function changePageZoom(direction: 'in' | 'out' | 'reset') {
  const change = direction === 'in' ? 0.1 : -0.1;
  pageZoom = direction === 'reset' ? 1 : Math.min(2, Math.max(0.5, Math.round((pageZoom + change) * 10) / 10));
  database.setPreference('pageZoom', String(pageZoom));
  for (const view of views.values()) view.webContents.setZoomFactor(pageZoom);
  if (sidebarPeeking) layoutSidebarPeek();
  publishState();
}

function activeTheme() {
  const space = database.listSpaces().find(candidate => candidate.id === activeSpaceId);
  return space?.theme ?? defaultTheme(space?.color ?? '#9b8afb');
}

function applySpaceAppearance() {
  const { appearance } = activeTheme();
  if (nativeTheme.themeSource !== appearance) nativeTheme.themeSource = appearance;
  paintWindow();
}

// The window's own color shows for a moment while it grows, before the shell has drawn there.
function paintWindow() {
  if (window && !window.isDestroyed()) window.setBackgroundColor(spaceColors(activeTheme(), nativeTheme.shouldUseDarkColors ? 'dark' : 'light').frame);
}

function handleShortcut(event: Electron.Event, input: Electron.Input, sourceTabId = focusedTabId) {
  const primary = process.platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta;
  if (!primary || input.alt || input.type !== 'keyDown') return;
  const key = input.key.toLowerCase();
  if (['=', '+', '-', '0'].includes(key)) {
    event.preventDefault();
    changePageZoom(key === '0' ? 'reset' : key === '-' ? 'out' : 'in');
    return;
  }
  if (input.shift) return;
  if (sourceTabId) focusedTabId = sourceTabId;
  if (paletteOpen && key === 'w') { event.preventDefault(); dismissPalette(); return; }
  if (paletteOpen && (key === 'l' || key === 'f')) dismissPalette();
  if (key === 'l') {
    event.preventDefault();
    const url = focusedView()?.webContents.getURL();
    focusAddressBar(url && url !== NEW_TAB_URL ? url : '');
  }
  if (key === 'f') { event.preventDefault(); window.webContents.focus(); window.webContents.send('browser:focus-find'); publishState(); }
  if (key === 't') { event.preventDefault(); showPalette(); }
  if (key === 'w' && sourceTabId) { event.preventDefault(); closeTab(sourceTabId); }
}

function spacePartition(id: string) { return `persist:northstar-space-${id}`; }

function createView(tab: BrowserTab) {
  const partition = spacePartition(tab.spaceId);
  const view = new WebContentsView({ webPreferences: { partition, preload: join(__dirname, 'page-preload.js'), sandbox: true, contextIsolation: true } });
  view.webContents.setZoomFactor(pageZoom);
  const url = tab.url && !legacyNewTabs.has(tab.url) ? tab.url : NEW_TAB_URL;
  const setPageBackground = (target: string) => view.setBackgroundColor(target === NEW_TAB_URL ? '#00000000' : '#ffffff');
  setPageBackground(url);
  view.webContents.setWindowOpenHandler(({ url }) => {
    void createTab(url);
    return { action: 'deny' };
  });
  view.webContents.on('before-input-event', (event, input) => handleShortcut(event, input, tab.id));
  view.webContents.on('before-mouse-event', watchSidebarEdge);
  view.webContents.on('focus', () => { focusedTabId = tab.id; findResult = undefined; publishState(); });
  view.webContents.on('page-title-updated', (event) => { event.preventDefault(); updateTabFromView(tab, view); });
  view.webContents.on('zoom-changed', (_event, direction) => changePageZoom(direction));
  view.webContents.on('did-navigate', (_event, target) => {
    view.webContents.setZoomFactor(pageZoom);
    setPageBackground(target);
    clearMiniPlayerStateForTab(tab.id);
    recordVisit(tab, view);
  });
  view.webContents.on('did-navigate-in-page', () => recordVisit(tab, view));
  view.webContents.on('did-start-loading', publishState);
  view.webContents.on('did-stop-loading', publishState);
  view.webContents.on('page-favicon-updated', (_event, favicons) => {
    database.updateTab(tab.id, { favicon: favicons[0] }); publishState();
  });
  view.webContents.on('found-in-page', (_event, result) => {
    if (tab.id !== focusedTabId) return;
    findResult = { activeMatchOrdinal: result.activeMatchOrdinal, matches: result.matches };
    publishState();
  });
  view.webContents.on('destroyed', () => clearMiniPlayerStateForTab(tab.id));
  configurePartition(partition);
  views.set(tab.id, view);
  void view.webContents.loadURL(url).catch(() => undefined);
  return view;
}

function showTab(tabId: string) {
  dismissPalette();
  const tab = database.listTabs().find((candidate) => candidate.id === tabId);
  if (!tab) return;
  if (tab.id === splitTabId && splitView) {
    void exitAutomaticMiniPlayer(tab.id);
    focusedTabId = tab.id;
    splitView.webContents.focus();
    publishState();
    return;
  }
  if (tab.id === activeTabId && activeView) {
    void exitAutomaticMiniPlayer(tab.id);
    focusedTabId = tab.id;
    activeView.webContents.focus();
    publishState();
    return;
  }
  if (splitTabId && tab.spaceId !== activeSpaceId) closeSplit();
  if (activeView) {
    void requestAutomaticMiniPlayer(activeTabId);
    window.contentView.removeChildView(activeView);
  }
  activeTabId = tab.id;
  focusedTabId = tab.id;
  if (activeSpaceId !== tab.spaceId) {
    activeSpaceId = tab.spaceId;
    applySpaceAppearance();
  }
  database.setPreference('activeSpaceId', activeSpaceId);
  database.setPreference('activeTabId', activeTabId);
  database.updateTab(tab.id, { lastActiveAt: Date.now() });
  findResult = undefined;
  activeView = views.get(tab.id) ?? createView(tab);
  window.contentView.addChildView(activeView);
  raiseSidebarPeek();
  void exitAutomaticMiniPlayer(tab.id);
  activeView.setVisible(!overlayOpen);
  layoutViews();
  activeView.webContents.focus();
  publishState();
}

function openSplit(tabId: string) {
  const tab = database.listTabs().find((candidate) => candidate.id === tabId && candidate.spaceId === activeSpaceId);
  if (!tab || tab.id === activeTabId) return;
  if (splitView) window.contentView.removeChildView(splitView);
  splitTabId = tab.id;
  focusedTabId = tab.id;
  database.setPreference('splitTabId', tab.id);
  splitView = views.get(tab.id) ?? createView(tab);
  window.contentView.addChildView(splitView);
  raiseSidebarPeek();
  splitView.setVisible(!overlayOpen);
  layoutViews();
  splitView.webContents.focus();
  publishState();
}

function closeSplit() {
  if (splitView) {
    void requestAutomaticMiniPlayer(splitTabId);
    window.contentView.removeChildView(splitView);
  }
  splitView = undefined;
  splitTabId = undefined;
  focusedTabId = activeTabId;
  database.setPreference('splitTabId', '');
  layoutViews();
  activeView?.webContents.focus();
  publishState();
}

function createTab(input = '') {
  const tab = database.createTab(activeSpaceId, normalizeInput(input));
  showTab(tab.id);
  return tab;
}

function removeTab(tabId: string, archive: boolean) {
  const view = views.get(tabId);
  if (view) {
    if (miniPlayerTabId === tabId) {
      void exitAutomaticMiniPlayer(tabId);
      clearMiniPlayerStateForTab(tabId);
    }
    if (view === activeView || view === splitView) window.contentView.removeChildView(view);
    view.webContents.close();
    views.delete(tabId);
  }
  archive ? database.archiveTab(tabId) : database.closeTab(tabId);
  if (tabId === splitTabId) {
    splitView = undefined;
    splitTabId = undefined;
    focusedTabId = activeTabId;
    database.setPreference('splitTabId', '');
    layoutViews();
    activeView?.webContents.focus();
    publishState();
    return;
  }
  if (tabId === activeTabId) {
    if (splitView && splitTabId) {
      activeView = splitView;
      activeTabId = splitTabId;
      focusedTabId = activeTabId;
      splitView = undefined;
      splitTabId = undefined;
      database.setPreference('activeTabId', activeTabId);
      database.setPreference('splitTabId', '');
      layoutViews();
      activeView.webContents.focus();
      publishState();
      return;
    }
    activeView = undefined;
    activeTabId = undefined;
    focusedTabId = undefined;
    const next = database.listTabs().find((tab) => tab.spaceId === activeSpaceId);
    next ? showTab(next.id) : createTab();
  } else publishState();
}

function closeTab(tabId: string) { removeTab(tabId, false); }
function archiveTab(tabId: string) { removeTab(tabId, true); }

function restoreTab(tabId: string) {
  database.restoreTab(tabId);
  showTab(tabId);
}

async function clearDeletedSpaceData(id: string) {
  await session.fromPartition(spacePartition(id)).clearData();
  database.finishSpaceCleanup(id);
}

async function confirmDeleteSpace(id: string) {
  const spaces = database.listSpaces();
  const space = spaces.find((candidate) => candidate.id === id);
  if (!space || window.isDestroyed()) return;
  const detail = 'This permanently deletes its tabs (including archived tabs), folders, cookies, and site data.';
  const choice = dialog.showMessageBoxSync(window, {
    type: 'warning', message: `Delete “${space.name}”?`,
    detail: spaces.length === 1 ? `${detail} A new Personal space will open.` : detail,
    buttons: ['Cancel', 'Delete Space'], defaultId: 0, cancelId: 0, noLink: true
  });
  if (choice !== 1) return;

  const partition = spacePartition(id);
  const targetSession = session.fromPartition(partition);
  const nextTabId = database.deleteSpace(id, NEW_TAB_URL);
  if (pendingPermission?.partition === partition) {
    pendingPermission.callback(false);
    pendingPermission = undefined;
  }
  if (nextTabId) {
    if (activeView) window.contentView.removeChildView(activeView);
    if (splitView) window.contentView.removeChildView(splitView);
    activeView = splitView = undefined;
    focusedTabId = activeTabId = splitTabId = undefined;
  }
  for (const [tabId, view] of views) {
    if (view.webContents.session !== targetSession) continue;
    views.delete(tabId);
    clearMiniPlayerStateForTab(tabId);
    view.webContents.close();
  }
  configuredPartitions.delete(partition);
  if (nextTabId) showTab(nextTabId);
  else publishState();
  await clearDeletedSpaceData(id);
}

function selectSpace(id: string) {
  if (id === activeSpaceId || !database.listSpaces().some((space) => space.id === id)) return;
  const tab = database.listTabs().filter((candidate) => candidate.spaceId === id).sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];
  showTab(tab?.id ?? database.createTab(id, NEW_TAB_URL).id);
}

function installIPC() {
  ipcMain.on('browser:picture-in-picture-state', (event, active: unknown) => {
    if (typeof active !== 'boolean') return;
    const tabId = tabIdForWebContentsId(event.sender.id);
    if (!tabId) return;
    if (active) {
      miniPlayerTabId = tabId;
      if (pendingAutomaticMiniPlayerRequest?.tabId === tabId) automaticMiniPlayerTabId = tabId;
    } else if (miniPlayerTabId === tabId) {
      miniPlayerTabId = undefined;
      if (automaticMiniPlayerTabId === tabId) automaticMiniPlayerTabId = undefined;
    }
    publishState();
  });
  ipcMain.on('browser:start-page-submit', (event, text: string) => {
    if (event.senderFrame !== event.sender.mainFrame || event.sender.getURL() !== NEW_TAB_URL || typeof text !== 'string' || !text.trim()) return;
    if (!tabIdForWebContentsId(event.sender.id)) return;
    void event.sender.loadURL(normalizeInput(text)).catch(() => undefined);
  });
  ipcMain.handle('browser:get-state', () => browserState());
  ipcMain.handle('browser:create-tab', (_event, input?: string) => input === undefined ? showPalette() : createTab(input));
  ipcMain.on('browser:palette-ready', event => {
    if (event.sender === paletteView.webContents && paletteOpen) sendPaletteData();
  });
  ipcMain.on('browser:finish-new-tab', (event, action?: PaletteAction) => {
    if (event.sender === paletteView.webContents && paletteOpen) finishPalette(action);
  });
  ipcMain.handle('browser:select-tab', (_event, id: string) => showTab(id));
  ipcMain.handle('browser:close-tab', (_event, id: string) => closeTab(id));
  ipcMain.handle('browser:toggle-pin', (_event, id: string) => {
    const tab = database.listTabs().find((candidate) => candidate.id === id);
    if (tab) database.updateTab(id, { pinned: !tab.pinned });
    publishState();
  });
  ipcMain.handle('browser:toggle-favorite', (_event, id: string) => {
    const tab = database.listTabs().find((candidate) => candidate.id === id);
    if (tab) database.updateTab(id, { favorite: !tab.favorite });
    publishState();
  });
  ipcMain.handle('browser:create-folder', (_event, name: string, parentId?: string) => {
    database.createFolder(activeSpaceId, name.trim() || 'New Folder', parentId);
    publishState();
  });
  ipcMain.handle('browser:move-tab', (_event, id: string, folderId: string | null, beforeTabId?: string) => {
    database.moveTab(id, folderId, beforeTabId);
    publishState();
  });
  ipcMain.handle('browser:rename-folder', (_event, id: string, name: string) => {
    const folder = database.listFolders().find((candidate) => candidate.id === id);
    if (folder && name.trim()) database.renameFolder(id, name.trim());
    publishState();
  });
  ipcMain.handle('browser:delete-folder', (_event, id: string) => {
    database.deleteFolder(id);
    publishState();
  });
  ipcMain.handle('browser:archive-tab', (_event, id: string) => archiveTab(id));
  ipcMain.handle('browser:restore-tab', (_event, id: string) => restoreTab(id));
  ipcMain.handle('browser:open-split', (_event, id: string) => openSplit(id));
  ipcMain.handle('browser:close-split', () => closeSplit());
  ipcMain.on('browser:space-actions', (event, id: string) => {
    if (window.isDestroyed() || (event.sender !== window.webContents && event.sender !== sidebarView.webContents)) return;
    const space = database.listSpaces().find((candidate) => candidate.id === id);
    if (!space) return;
    Menu.buildFromTemplate([{ label: 'Edit Space Theme…', click: () => {
      selectSpace(id);
      window.webContents.send('browser:edit-space-theme', space);
    } }, { label: 'Import from Arc…', click: () => window.webContents.send('browser:palette-command', 'import') },
    { type: 'separator' }, { label: 'Delete Space…', click: () => {
      void confirmDeleteSpace(id).catch((error) => {
        dialog.showErrorBox('Space deletion', database.pendingSpaceCleanup().includes(id)
          ? 'The space was deleted. Havril will retry clearing its site data at next launch.'
          : String(error));
      });
    } }]).popup({ window });
  });
  ipcMain.handle('browser:create-space', (_event, name: string) => {
    const colors = ['#9b8afb', '#ef8d75', '#57bba7', '#e4b95e', '#70a6e8'];
    const space = database.createSpace(name.trim() || 'New Space', colors[database.listSpaces().length % colors.length]);
    showTab(database.createTab(space.id, NEW_TAB_URL).id);
  });
  ipcMain.handle('browser:import-arc', async () => {
    const defaultPath = join(app.getPath('appData'), 'Arc', 'StorableSidebar.json');
    const result = await dialog.showOpenDialog(window, {
      title: 'Import current Arc sidebar', defaultPath,
      buttonLabel: 'Import current sidebar', properties: ['openFile'], filters: [{ name: 'Arc Sidebar', extensions: ['json'] }]
    });
    if (result.canceled || !result.filePaths[0]) return { canceled: true, spaces: 0, folders: 0, tabs: 0 };
    const parsed = parseArcSidebar(JSON.parse(await readFile(result.filePaths[0], 'utf8')));
    const imported = database.importArcSpaces(parsed);
    publishState();
    return { canceled: false, ...imported };
  });
  ipcMain.handle('browser:select-space', (_event, id: string) => selectSpace(id));
  ipcMain.handle('browser:save-space-theme', (event, id: string, theme) => {
    if (event.sender !== window.webContents) throw new Error('Invalid theme editor');
    database.saveSpaceTheme(id, theme);
    if (activeSpaceId === id) applySpaceAppearance();
    publishState();
  });
  ipcMain.handle('browser:navigate', (_event, input: string) => {
    const target = normalizeInput(input);
    if (process.env.NORTHSTAR_CAPTURE_PATH) captureNavigationRequest = target;
    const view = focusedView();
    if (view) {
      view.webContents.focus();
      void view.webContents.loadURL(target).catch(() => undefined);
    }
  });
  ipcMain.handle('browser:go-back', () => {
    const view = focusedView();
    if (view?.webContents.navigationHistory.canGoBack()) view.webContents.navigationHistory.goBack();
  });
  ipcMain.handle('browser:go-forward', () => {
    const view = focusedView();
    if (view?.webContents.navigationHistory.canGoForward()) view.webContents.navigationHistory.goForward();
  });
  ipcMain.handle('browser:reload', () => focusedView()?.webContents.reload());
  ipcMain.handle('browser:find-in-page', (_event, text: string, findNext = false, forward = true) => {
    const view = focusedView();
    if (!view) return;
    if (!text) {
      view.webContents.stopFindInPage('clearSelection');
      findResult = undefined;
      publishState();
      return;
    }
    view.webContents.findInPage(text, { findNext, forward });
  });
  ipcMain.handle('browser:stop-find', () => {
    focusedView()?.webContents.stopFindInPage('clearSelection');
    findResult = undefined;
    publishState();
  });
  ipcMain.handle('browser:set-zoom', (_event, direction: 'in' | 'out' | 'reset') => changePageZoom(direction));
  ipcMain.handle('browser:toggle-mini-player', () => {
    miniPlayerEnabled = !miniPlayerEnabled;
    database.setPreference(MINI_PLAYER_ENABLED_PREFERENCE, String(miniPlayerEnabled));
    if (!miniPlayerEnabled) void exitAutomaticMiniPlayer(automaticMiniPlayerTabId);
    publishState();
    return miniPlayerEnabled;
  });
  ipcMain.handle('browser:respond-permission', (_event, id: string, allow: boolean) => {
    if (!pendingPermission || pendingPermission.request.id !== id) return;
    const callback = pendingPermission.callback;
    pendingPermission = undefined;
    callback(Boolean(allow));
    publishState();
  });
  ipcMain.handle('browser:reveal-download', (_event, path: string) => {
    const allowed = database.listDownloads().some((download) => download.path === path && download.state === 'completed');
    if (allowed) shell.showItemInFolder(path);
  });
  ipcMain.on('browser:set-content-bounds', (_event, next) => {
    contentBounds = { x: Math.max(0, Math.round(next.x)), y: Math.max(0, Math.round(next.y)), width: Math.max(1, Math.round(next.width)), height: Math.max(1, Math.round(next.height)) };
    layoutViews();
  });
  ipcMain.on('browser:set-sidebar-collapsed', (_event, collapsed: boolean) => {
    sidebarCollapsed = Boolean(collapsed);
    if (!sidebarCollapsed) closeSidebarPeek(false);
  });
  ipcMain.on('browser:sidebar-ui', (event, ui: SidebarUi) => {
    const other = event.sender === sidebarView.webContents ? window.webContents : sidebarView.webContents;
    other.send('browser:sidebar-ui', ui);
  });
  ipcMain.on('browser:sidebar-request', (_event, request: SidebarRequest) => window.webContents.send('browser:sidebar-request', request));
  ipcMain.on('browser:focus-page', () => { if (!overlayOpen) focusedView()?.webContents.focus(); });
  ipcMain.on('browser:set-overlay-open', (_event, open: boolean) => {
    overlayOpen = Boolean(open);
    setPageViewsVisible(!overlayOpen);
    if (overlayOpen) closeSidebarPeek();
    if (overlayOpen) window.webContents.focus();
    else focusedView()?.webContents.focus();
  });
}

async function createWindow() {
  window = new BrowserWindow({
    width: 1440, height: 920, minWidth: 900, minHeight: 620, show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#141417' : '#f3f3f5',
    titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 18 },
    webPreferences: { preload: join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  window.webContents.on('did-fail-load', (_event, code, description) => console.error('Renderer load failed', code, description));
  window.webContents.on('render-process-gone', (_event, details) => console.error('Renderer exited', details));
  window.webContents.on('console-message', (details) => console.log(`[renderer:${details.level}] ${details.message}`));
  window.once('ready-to-show', () => { window.show(); window.focus(); app.focus({ steal: true }); });
  const palette = prepareOverlay('new-tab');
  paletteView = palette.view;
  const sidebar = prepareOverlay('sidebar');
  sidebarView = sidebar.view;
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) await window.loadURL(devUrl); else await window.loadFile(join(__dirname, '../dist-renderer/index.html'));
  window.show();
  window.focus();
  window.moveTop();
  app.focus({ steal: true });
  window.on('resize', () => {
    if (paletteOpen) layoutPalette();
    if (sidebarPeeking) layoutSidebarPeek();
    publishState();
  });
  window.on('blur', () => {
    if (windowBlurTimer) clearTimeout(windowBlurTimer);
    windowBlurTimer = setTimeout(() => {
      windowBlurTimer = undefined;
      if (!window.isDestroyed() && !window.isFocused()) void requestAutomaticMiniPlayerFromVisibleTabs();
    }, 180);
  });
  window.on('minimize', () => { void requestAutomaticMiniPlayerFromVisibleTabs(); });
  window.on('focus', () => {
    if (windowBlurTimer) clearTimeout(windowBlurTimer);
    windowBlurTimer = undefined;
    if (automaticMiniPlayerTabId === activeTabId || automaticMiniPlayerTabId === splitTabId) void exitAutomaticMiniPlayer(automaticMiniPlayerTabId);
  });
  window.on('closed', () => {
    clearInterval(sidebarPeekTimer);
    clearTimeout(sidebarSlideTimer);
    sidebarPeekTimer = undefined;
    sidebarPeeking = false;
    if (windowBlurTimer) clearTimeout(windowBlurTimer);
    windowBlurTimer = undefined;
    pendingPermission?.callback(false);
    pendingPermission = undefined;
    activeView = splitView = undefined;
    activeTabId = splitTabId = focusedTabId = undefined;
    findResult = undefined;
    overlayOpen = false;
    paletteOpen = false;
    for (const { webContents } of [paletteView, sidebarView]) if (!webContents.isDestroyed()) webContents.close();
    for (const [tabId, view] of views) {
      clearMiniPlayerStateForTab(tabId);
      if (!view.webContents.isDestroyed()) view.webContents.close();
    }
    views.clear();
  });
  window.webContents.on('before-input-event', handleShortcut);
  window.webContents.on('before-mouse-event', watchSidebarEdge);
  await Promise.all([palette.ready, sidebar.ready]);
  const rememberedSpace = database.getPreference('activeSpaceId');
  activeSpaceId = database.listSpaces().some((space) => space.id === rememberedSpace) ? rememberedSpace! : database.listSpaces()[0].id;
  applySpaceAppearance();
  if (process.env.NORTHSTAR_CAPTURE_FIXTURE === '1' && database.listTabs().length === 0) {
    const documentation = database.createTab(activeSpaceId, NEW_TAB_URL);
    database.updateTab(documentation.id, { title: 'Documentation', pinned: true });
    const folder = database.createFolder(activeSpaceId, 'Research');
    const article = database.createTab(activeSpaceId, NEW_TAB_URL);
    database.updateTab(article.id, { title: 'Reading list' });
    database.moveTab(article.id, folder.id);
    const inbox = database.createTab(activeSpaceId, NEW_TAB_URL);
    database.updateTab(inbox.id, { title: 'Inbox' });
  }
  if (process.env.NORTHSTAR_CAPTURE_FIXTURE === '1') {
    if (!database.listTabs().some((tab) => tab.spaceId === activeSpaceId && tab.favorite)) {
      const favorite = database.createTab(activeSpaceId, NEW_TAB_URL);
      database.updateTab(favorite.id, { title: 'Design', favorite: true });
    }
    const fixtureTab = database.listTabs().find((candidate) => candidate.spaceId === activeSpaceId)!;
    database.recordHistory(fixtureTab.id, 'https://havril.local/welcome', 'Havril welcome');
    database.upsertDownload({
      id: 'capture-download', url: 'https://havril.local/guide.pdf', filename: 'havril-guide.pdf',
      path: join(app.getPath('downloads'), 'havril-guide.pdf'), state: 'completed', totalBytes: 1_572_864,
      receivedBytes: 1_572_864, startedAt: Date.now(), updatedAt: Date.now()
    });
    pendingPermission = {
      partition: spacePartition(activeSpaceId),
      request: { id: 'capture-permission', permission: 'microphone', origin: 'https://meet.example' },
      callback: (allowed) => console.log('Permission diagnostic', { allowed })
    };
  }
  const rememberedTab = database.getPreference('activeTabId');
  const tab = database.listTabs().find((candidate) => candidate.id === rememberedTab && candidate.spaceId === activeSpaceId)
    ?? database.listTabs().find((candidate) => candidate.spaceId === activeSpaceId);
  tab ? showTab(tab.id) : createTab();
  const rememberedSplit = database.getPreference('splitTabId');
  if (rememberedSplit && rememberedSplit !== activeTabId && database.listTabs().some((candidate) => candidate.id === rememberedSplit && candidate.spaceId === activeSpaceId)) {
    openSplit(rememberedSplit);
  }
  if (process.env.NORTHSTAR_CAPTURE_PATH) {
    setTimeout(async () => {
      const diagnostics = await window.webContents.executeJavaScript(`({
        readyState: document.readyState,
        rootChildren: document.querySelector('#root')?.childElementCount ?? -1,
        hasAPI: typeof window.northstar !== 'undefined'
      })`);
      console.log('Capture diagnostics', diagnostics);
      const image = await window.webContents.capturePage();
      await writeFile(process.env.NORTHSTAR_CAPTURE_PATH!, image.toPNG());
      if (process.env.NORTHSTAR_CAPTURE_FIXTURE === '1') {
        const sidebarScrollCheck = await window.webContents.executeJavaScript(`(() => {
          const sidebar = document.querySelector('.sidebar');
          const scroller = document.querySelector('.sidebar-scroll');
          if (!(sidebar instanceof HTMLElement) || !(scroller instanceof HTMLElement)) return { constrained: false, overflow: false, moved: false };
          const previousScrollTop = scroller.scrollTop;
          const probe = document.createElement('div');
          probe.style.height = '3000px';
          probe.style.flex = 'none';
          probe.dataset.scrollProbe = 'true';
          scroller.append(probe);
          const constrained = sidebar.getBoundingClientRect().height <= innerHeight;
          const overflow = scroller.scrollHeight > scroller.clientHeight;
          scroller.scrollTop = 200;
          const moved = scroller.scrollTop > 0;
          probe.remove();
          scroller.scrollTop = previousScrollTop;
          return { constrained, overflow, moved };
        })()`);
        console.log('Sidebar scroll diagnostics', sidebarScrollCheck);
        if (Object.values(sidebarScrollCheck).some((value) => !value)) throw new Error('Sidebar scroll runtime check failed');
        const disclosuresWork = await window.webContents.executeJavaScript(`(async () => {
          for (const [id, otherId] of [['favorite-items', 'pinned-items'], ['pinned-items', 'favorite-items']]) {
            const toggle = document.querySelector('button[aria-controls="' + id + '"]');
            const items = document.getElementById(id);
            const otherItems = document.getElementById(otherId);
            if (!toggle || !items || !otherItems || toggle.getAttribute('aria-expanded') !== 'false' || items.checkVisibility() || otherItems.checkVisibility()) return false;
            toggle.click();
            await Promise.resolve();
            if (toggle.getAttribute('aria-expanded') !== 'true' || !items.checkVisibility() || otherItems.checkVisibility()) return false;
            toggle.click();
            await Promise.resolve();
            if (toggle.getAttribute('aria-expanded') !== 'false' || items.checkVisibility() || otherItems.checkVisibility()) return false;
          }
          return true;
        })()`);
        if (!disclosuresWork) throw new Error('Favorites and Pinned must start collapsed and toggle independently');
        const commandTestInput = process.env.NORTHSTAR_NAVIGATION_CHECK_URL ?? 'example.com';
        const expectedNavigation = normalizeInput(commandTestInput);
        const commandInputCheck = await window.webContents.executeJavaScript(`(async () => {
          document.querySelector('.location-pill')?.click();
          await new Promise((resolve) => setTimeout(resolve, 100));
          const input = document.querySelector('.command-bar input');
          if (!(input instanceof HTMLInputElement)) return { open: false, focused: false, typed: false };
          input.focus();
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
          setter?.call(input, ${JSON.stringify(commandTestInput)});
          input.dispatchEvent(new Event('input', { bubbles: true }));
          await new Promise((resolve) => setTimeout(resolve, 50));
          return { open: Boolean(document.querySelector('.command-bar')), focused: document.activeElement === input, typed: input.value === ${JSON.stringify(commandTestInput)} };
        })()`);
        const captureExtension = extname(process.env.NORTHSTAR_CAPTURE_PATH!);
        const commandCapturePath = `${process.env.NORTHSTAR_CAPTURE_PATH!.slice(0, -captureExtension.length)}-command${captureExtension}`;
        const pageVisible = activeView?.getVisible() === true;
        const commandImage = await window.webContents.capturePage();
        await writeFile(commandCapturePath, commandImage.toPNG());
        const commandClosed = await window.webContents.executeJavaScript(`(async () => {
          document.querySelector('.command-bar')?.requestSubmit();
          await new Promise((resolve) => setTimeout(resolve, 100));
          return !document.querySelector('.command-bar');
        })()`);
        const navigationSubmitted = captureNavigationRequest === expectedNavigation;
        let navigationLoaded = false;
        for (let attempt = 0; attempt < 30; attempt += 1) {
          if (focusedView()?.webContents.getURL() === expectedNavigation) { navigationLoaded = true; break; }
          await new Promise((resolve) => setTimeout(resolve, 100));
        }
        if (navigationLoaded) {
          const navigationImage = await window.webContents.capturePage();
          const navigationCapturePath = `${process.env.NORTHSTAR_CAPTURE_PATH!.slice(0, -captureExtension.length)}-navigation${captureExtension}`;
          await writeFile(navigationCapturePath, navigationImage.toPNG());
          const pageImage = await focusedView()!.webContents.capturePage();
          const pageCapturePath = `${process.env.NORTHSTAR_CAPTURE_PATH!.slice(0, -captureExtension.length)}-page${captureExtension}`;
          await writeFile(pageCapturePath, pageImage.toPNG());
        }
        await focusedView()?.webContents.loadURL(NEW_TAB_URL);
        const miniPlayerFixtureReady = await focusedView()?.webContents.executeJavaScript(`(() => {
          const video = document.createElement('video');
          video.id = 'northstar-mini-player-fixture';
          video.style.cssText = 'display:block;width:640px;height:360px';
          Object.defineProperties(video, {
            paused: { configurable: true, value: false },
            ended: { configurable: true, value: false },
            readyState: { configurable: true, value: HTMLMediaElement.HAVE_ENOUGH_DATA },
            disablePictureInPicture: { configurable: true, value: false }
          });
          Object.defineProperty(document, 'pictureInPictureEnabled', { configurable: true, value: true });
          Object.defineProperty(video, 'requestPictureInPicture', { configurable: true, value: async () => {
            window.__northstarMiniPlayerRequested = true;
            return video;
          } });
          document.body.append(video);
          return video.getBoundingClientRect().width >= 120;
        })()`);
        const previousMiniPlayerEnabled = miniPlayerEnabled;
        miniPlayerEnabled = true;
        const miniPlayerRequested = await requestAutomaticMiniPlayer(activeTabId);
        const miniPlayerScriptInvoked = await focusedView()?.webContents.executeJavaScript(`Boolean(window.__northstarMiniPlayerRequested)`);
        if (activeTabId) clearMiniPlayerStateForTab(activeTabId);
        miniPlayerEnabled = previousMiniPlayerEnabled;
        await focusedView()?.webContents.executeJavaScript(`(() => {
          document.querySelector('#northstar-mini-player-fixture')?.remove();
          delete window.__northstarMiniPlayerRequested;
          delete document.pictureInPictureEnabled;
        })()`);
        console.log('Mini-player diagnostics', { fixtureReady: miniPlayerFixtureReady, requested: miniPlayerRequested, scriptInvoked: miniPlayerScriptInvoked });
        if (!miniPlayerFixtureReady || !miniPlayerRequested || !miniPlayerScriptInvoked) throw new Error('Mini-player runtime check failed');
        console.log('Command bar diagnostics', { ...commandInputCheck, pageVisible, submitted: navigationSubmitted, loaded: navigationLoaded, closed: commandClosed, pageRestored: !overlayOpen });
        if (!commandInputCheck.open || !commandInputCheck.focused || !commandInputCheck.typed || !pageVisible || !navigationSubmitted || (process.env.NORTHSTAR_NAVIGATION_CHECK_URL && !navigationLoaded) || !commandClosed || overlayOpen) throw new Error('Command bar runtime check failed');
        const organizationCheck = await window.webContents.executeJavaScript(`(async () => {
          const initial = await window.northstar.getState();
          const folder = initial.folders.find((item) => item.spaceId === initial.activeSpaceId);
          const rootTab = initial.tabs.find((tab) => tab.spaceId === initial.activeSpaceId && !tab.folderId && !tab.favorite);
          if (!folder || !rootTab) return { moved: false, favorited: false, restored: false };
          await window.northstar.moveTab(rootTab.id, folder.id);
          const moved = (await window.northstar.getState()).tabs.find((tab) => tab.id === rootTab.id)?.folderId === folder.id;
          await window.northstar.toggleFavorite(rootTab.id);
          const favorited = (await window.northstar.getState()).tabs.find((tab) => tab.id === rootTab.id)?.favorite === true;
          await window.northstar.toggleFavorite(rootTab.id);
          await window.northstar.moveTab(rootTab.id, null);
          if (rootTab.pinned !== folder.pinned) await window.northstar.togglePin(rootTab.id);
          const restoredTab = (await window.northstar.getState()).tabs.find((tab) => tab.id === rootTab.id);
          return { moved, favorited, restored: !restoredTab?.folderId && !restoredTab?.favorite };
        })()`);
        console.log('Organization diagnostics', organizationCheck);
        if (!organizationCheck.moved || !organizationCheck.favorited || !organizationCheck.restored) throw new Error('Organization runtime check failed');
        const dailyBrowserCheck = await window.webContents.executeJavaScript(`(async () => {
          const initial = await window.northstar.getState();
          const checkZoom = async (direction, expected) => {
            await window.northstar.setZoom(direction);
            await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
            const sidebar = document.querySelector('.sidebar').getBoundingClientRect();
            const icon = document.querySelector('.sidebar-header .icon-button svg').getBoundingClientRect();
            const page = document.querySelector('.web-content').getBoundingClientRect();
            return (await window.northstar.getState()).zoomFactor === expected
              && Math.abs(icon.width - 18 * expected) < 1
              && Math.abs(sidebar.width - 292 * expected) < 1
              && Math.abs(sidebar.height - innerHeight) < 1
              && Math.abs(page.left - sidebar.right - 8) < 1;
          };
          await window.northstar.setZoom('reset');
          const zoomed = await checkZoom('out', 0.9) && await checkZoom('reset', 1) && await checkZoom('in', 1.1);
          const reset = await checkZoom('reset', 1);
          await window.northstar.findInPage('Havril');
          await new Promise((resolve) => setTimeout(resolve, 100));
          const findMatches = (await window.northstar.getState()).findResult?.matches ?? 0;
          await window.northstar.stopFind();
          if (initial.permissionRequest) await window.northstar.respondPermission(initial.permissionRequest.id, false);
          return { history: initial.history.length, downloads: initial.downloads.length, zoomed, reset, findMatches, permissionResponded: Boolean(initial.permissionRequest) };
        })()`);
        console.log('Daily browser diagnostics', dailyBrowserCheck);
        if (!dailyBrowserCheck.history || !dailyBrowserCheck.downloads || !dailyBrowserCheck.zoomed || !dailyBrowserCheck.reset || !dailyBrowserCheck.findMatches || !dailyBrowserCheck.permissionResponded) throw new Error('Daily browser runtime check failed');
        const workspaceCheck = await window.webContents.executeJavaScript(`(async () => {
          const initial = await window.northstar.getState();
          const splitTarget = initial.tabs.find((tab) => tab.spaceId === initial.activeSpaceId && tab.id !== initial.activeTabId);
          if (!splitTarget || !initial.activeTabId) return { split: false, focused: false, closed: false, archived: false, restored: false, nested: false, renamed: false, promoted: false, deleted: false };
          await window.northstar.openSplit(splitTarget.id);
          const splitState = await window.northstar.getState();
          const split = splitState.splitTabId === splitTarget.id;
          const focused = splitState.focusedTabId === splitTarget.id;
          await window.northstar.closeSplit();
          const closed = !(await window.northstar.getState()).splitTabId;
          await window.northstar.archiveTab(splitTarget.id);
          const archived = (await window.northstar.getState()).archivedTabs.some((tab) => tab.id === splitTarget.id);
          await window.northstar.restoreTab(splitTarget.id);
          const restored = (await window.northstar.getState()).tabs.some((tab) => tab.id === splitTarget.id);
          await window.northstar.createFolder('Runtime folder');
          const folder = (await window.northstar.getState()).folders.find((candidate) => candidate.name === 'Runtime folder');
          if (!folder) return { split, focused, closed, archived, restored, nested: false, renamed: false, promoted: false, deleted: false };
          await window.northstar.createFolder('Runtime child folder', folder.id);
          const childFolder = (await window.northstar.getState()).folders.find((candidate) => candidate.name === 'Runtime child folder');
          const nested = childFolder?.parentId === folder.id;
          await window.northstar.renameFolder(folder.id, 'Renamed runtime folder');
          const renamed = (await window.northstar.getState()).folders.some((candidate) => candidate.id === folder.id && candidate.name === 'Renamed runtime folder');
          await window.northstar.deleteFolder(folder.id);
          const afterDelete = await window.northstar.getState();
          const promoted = Boolean(childFolder) && !afterDelete.folders.find((candidate) => candidate.id === childFolder.id)?.parentId;
          const deleted = !afterDelete.folders.some((candidate) => candidate.id === folder.id);
          if (childFolder) await window.northstar.deleteFolder(childFolder.id);
          return { split, focused, closed, archived, restored, nested, renamed, promoted, deleted };
        })()`);
        console.log('Workspace diagnostics', workspaceCheck);
        if (Object.values(workspaceCheck).some((value) => !value)) throw new Error('Workspace runtime check failed');
        if (!database.listSpaces().some((space) => space.name === 'Import hierarchy verification')) {
          database.importArcSpaces([{ name: 'Import hierarchy verification', folders: [
            { sourceId: 'import-folder', name: 'Imported folder', pinned: true, position: 1 },
            { sourceId: 'import-nested-folder', name: 'Imported nested folder', parentSourceId: 'import-folder', pinned: true, position: 0 }
          ], tabs: [
            { title: 'Imported favorite', url: 'https://example.com/', pinned: false, favorite: true, position: 0, lastActiveAt: Date.now() },
            { title: 'Imported folder tab', url: 'https://example.org/', pinned: true, favorite: false, folderSourceId: 'import-nested-folder', position: 0, lastActiveAt: Date.now() }
          ] }]);
        }
        const importedSpace = database.listSpaces().find((space) => space.name === 'Import hierarchy verification');
        const importedTabs = database.listTabs().filter((tab) => tab.spaceId === importedSpace?.id);
        const importedFolder = database.listFolders().find((folder) => folder.spaceId === importedSpace?.id && folder.name === 'Imported folder');
        const importedNestedFolder = database.listFolders().find((folder) => folder.spaceId === importedSpace?.id && folder.name === 'Imported nested folder');
        const importCheck = {
          favorite: importedTabs.some((tab) => tab.favorite),
          nestedFolder: importedNestedFolder?.parentId === importedFolder?.id,
          nestedTab: importedTabs.some((tab) => tab.folderId === importedNestedFolder?.id)
        };
        console.log('Import persistence diagnostics', importCheck);
        if (Object.values(importCheck).some((value) => !value)) throw new Error('Import persistence check failed');
      }
      if (process.env.NORTHSTAR_CAPTURE_AND_QUIT === '1') app.quit();
    }, 750);
  }
}

app.whenReady().then(async () => {
  if (process.platform === 'darwin') {
    if (!app.isPackaged) app.dock?.setIcon(join(app.getAppPath(), 'assets/dock.png'));
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]));
  } else Menu.setApplicationMenu(null);
  database = new BrowserDatabase();
  for (const id of database.pendingSpaceCleanup()) {
    void clearDeletedSpaceData(id).catch((error) => console.error('Space data cleanup failed', error));
  }
  const savedZoom = Number(database.getPreference('pageZoom'));
  pageZoom = savedZoom >= 0.5 && savedZoom <= 2 ? savedZoom : 1;
  miniPlayerEnabled = parseMiniPlayerEnabled(database.getPreference(MINI_PLAYER_ENABLED_PREFERENCE));
  installIPC();
  nativeTheme.on('updated', paintWindow);
  await createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow(); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => {
  if (windowBlurTimer) clearTimeout(windowBlurTimer);
  windowBlurTimer = undefined;
  pendingPermission?.callback(false);
  pendingPermission = undefined;
});
