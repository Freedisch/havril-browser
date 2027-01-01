import { app, type WebContents, type WebPreferences } from 'electron';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { SPLIT_GAP } from '../../shared/layout';
import type { Services } from '../app/services';
import type { StartupHooks } from '../app/window';
import { NEW_TAB_URL, normalizeInput } from '../browser/new-tab-page';
import { spacePartition } from '../browser/sessions';
import { runAdBlockChecks } from './adblock-check';
import { isolateBrowserImports, runCredentialChecks, runSettingsChecks } from './credentials-check';
import { runDevToolsCheck } from './devtools-check';
import { runLinkPreviewCheck } from './link-preview-check';
import { runMediaCheck } from './media-check';
import { runMeetingCheck } from './meeting-check';

export { captureVault } from './credentials-check';

/**
 * `npm run capture` starts Havril with a throwaway profile, takes screenshots and drives the real shell through its
 * main features. Any failed check throws, so the run fails. Production code never imports this file.
 */
export function captureHooks(services: Services): StartupHooks {
  // Electron can leave the window running after an async assertion fails.
  process.on('unhandledRejection', (error) => {
    console.error('Capture failed', error);
    app.exit(1);
  });
  isolateBrowserImports(services);
  let navigationRequest = '';
  services.tabs.onNavigate = (target) => { navigationRequest = target; };
  return {
    beforeRestore: async () => {
      if (process.env.NORTHSTAR_CAPTURE_FIXTURE !== '1') return;
      // The sample permission request opens the sidebar, so look first.
      const sidebarHidden = await services.shell.window.webContents.executeJavaScript(`(async () => {
        while (!document.querySelector('#browser-sidebar')) await new Promise((resolve) => setTimeout(resolve, 20));
        return document.querySelector('#browser-sidebar').hidden;
      })()`);
      if (!sidebarHidden) throw new Error('The sidebar must start hidden');
      seedFixtures(services);
    },
    afterRestore: () => { setTimeout(() => void runChecks(services, () => navigationRequest), 750); }
  };
}

/** Sample tabs, history, a download and a permission request, so every part of the sidebar has something to show. */
function seedFixtures({ db, tabs, permissions }: Services) {
  const spaceId = tabs.activeSpaceId;
  if (db.listTabs().length === 0) {
    const documentation = db.createTab(spaceId, NEW_TAB_URL);
    db.updateTab(documentation.id, { title: 'Documentation', pinned: true });
    const folder = db.createFolder(spaceId, 'Research');
    const article = db.createTab(spaceId, NEW_TAB_URL);
    db.updateTab(article.id, { title: 'Reading list' });
    db.moveTab(article.id, folder.id);
    const inbox = db.createTab(spaceId, NEW_TAB_URL);
    db.updateTab(inbox.id, { title: 'Inbox' });
  }
  if (!db.listTabs().some((tab) => tab.spaceId === spaceId && tab.favorite)) {
    const favorite = db.createTab(spaceId, NEW_TAB_URL);
    db.updateTab(favorite.id, { title: 'Design', favorite: true });
  }
  const fixtureTab = db.listTabs().find((candidate) => candidate.spaceId === spaceId)!;
  db.recordHistory(fixtureTab.id, 'https://havril.local/welcome', 'Havril welcome');
  db.upsertDownload({
    id: 'capture-download', url: 'https://havril.local/guide.pdf', filename: 'havril-guide.pdf',
    path: join(app.getPath('downloads'), 'havril-guide.pdf'), state: 'completed', totalBytes: 1_572_864,
    receivedBytes: 1_572_864, startedAt: Date.now(), updatedAt: Date.now()
  });
  permissions.showForCapture({
    partition: spacePartition(spaceId),
    request: { id: 'capture-permission', permission: 'media', mediaTypes: ['audio'], forPage: true, origin: 'https://meet.example' },
    callback: (allowed) => console.log('Permission diagnostic', { allowed })
  });
}

async function runChecks(services: Services, navigationRequestOf: () => string) {
  const { db, shell, tabs, miniPlayer } = services;
  const diagnostics = await shell.window.webContents.executeJavaScript(`({
    readyState: document.readyState,
    rootChildren: document.querySelector('#root')?.childElementCount ?? -1,
    hasAPI: typeof window.northstar !== 'undefined'
  })`);
  console.log('Capture diagnostics', diagnostics);
  const image = await shell.window.webContents.capturePage();
  await writeFile(process.env.NORTHSTAR_CAPTURE_PATH!, image.toPNG());
  if (process.env.NORTHSTAR_CAPTURE_FIXTURE === '1') {
    if (!tabs.activeView) throw new Error('Missing active tab');
    for (const view of [shell.window, shell.palette, shell.sidebar, tabs.activeView]) {
      // Electron exposes the effective preferences at runtime, outside its public typings.
      const contents = view.webContents as WebContents & { getLastWebPreferences(): WebPreferences };
      const prefs = contents.getLastWebPreferences();
      if (!prefs.sandbox || !prefs.contextIsolation || prefs.nodeIntegration || !prefs.webSecurity) {
        throw new Error(`Unsafe renderer preferences for webContents ${contents.id}`);
      }
    }
    const sidebarScrollCheck = await shell.window.webContents.executeJavaScript(`(() => {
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
    const disclosuresWork = await shell.window.webContents.executeJavaScript(`(async () => {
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
    const foldersWork = await shell.window.webContents.executeJavaScript(`(async () => {
      const section = document.querySelector('button[aria-controls="pinned-items"]');
      section.click();
      await Promise.resolve();
      const folder = document.querySelector('#pinned-items .folder-row');
      const states = [];
      for (let click = 0; click < 3; click += 1) {
        states.push(folder?.getAttribute('aria-expanded') + ':' + Boolean(folder?.parentElement.querySelector('.folder-tabs')));
        folder?.click();
        await Promise.resolve();
      }
      folder?.click();
      section.click();
      await Promise.resolve();
      return states.join() === 'false:false,true:true,false:false';
    })()`);
    if (!foldersWork) throw new Error('Folders must start closed and open with a click');
    const commandTestInput = process.env.NORTHSTAR_NAVIGATION_CHECK_URL ?? 'example.com';
    const expectedNavigation = normalizeInput(commandTestInput);
    const commandInputCheck = await shell.window.webContents.executeJavaScript(`(async () => {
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
    const pageVisible = tabs.activeView?.getVisible() === true;
    const commandImage = await shell.window.webContents.capturePage();
    await writeFile(commandCapturePath, commandImage.toPNG());
    const commandClosed = await shell.window.webContents.executeJavaScript(`(async () => {
      document.querySelector('.command-bar')?.requestSubmit();
      await new Promise((resolve) => setTimeout(resolve, 100));
      return !document.querySelector('.command-bar');
    })()`);
    const navigationSubmitted = navigationRequestOf() === expectedNavigation;
    let navigationLoaded = false;
    for (let attempt = 0; attempt < 30; attempt += 1) {
      if (tabs.focusedView()?.webContents.getURL() === expectedNavigation) { navigationLoaded = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    if (navigationLoaded) {
      const navigationImage = await shell.window.webContents.capturePage();
      const navigationCapturePath = `${process.env.NORTHSTAR_CAPTURE_PATH!.slice(0, -captureExtension.length)}-navigation${captureExtension}`;
      await writeFile(navigationCapturePath, navigationImage.toPNG());
      const pageImage = await tabs.focusedView()!.webContents.capturePage();
      const pageCapturePath = `${process.env.NORTHSTAR_CAPTURE_PATH!.slice(0, -captureExtension.length)}-page${captureExtension}`;
      await writeFile(pageCapturePath, pageImage.toPNG());
    }
    await tabs.focusedView()?.webContents.loadURL(NEW_TAB_URL);
    const miniPlayerFixtureReady = await tabs.focusedView()?.webContents.executeJavaScript(`(() => {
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
    const previousMiniPlayerEnabled = miniPlayer.enabled;
    miniPlayer.enabled = true;
    const miniPlayerRequested = await miniPlayer.request(tabs.activeTabId);
    const miniPlayerScriptInvoked = await tabs.focusedView()?.webContents.executeJavaScript(`Boolean(window.__northstarMiniPlayerRequested)`);
    if (tabs.activeTabId) miniPlayer.forget(tabs.activeTabId);
    miniPlayer.enabled = previousMiniPlayerEnabled;
    await tabs.focusedView()?.webContents.executeJavaScript(`(() => {
      document.querySelector('#northstar-mini-player-fixture')?.remove();
      delete window.__northstarMiniPlayerRequested;
      delete document.pictureInPictureEnabled;
    })()`);
    console.log('Mini-player diagnostics', { fixtureReady: miniPlayerFixtureReady, requested: miniPlayerRequested, scriptInvoked: miniPlayerScriptInvoked });
    if (!miniPlayerFixtureReady || !miniPlayerRequested || !miniPlayerScriptInvoked) throw new Error('Mini-player runtime check failed');
    console.log('Command bar diagnostics', { ...commandInputCheck, pageVisible, submitted: navigationSubmitted, loaded: navigationLoaded, closed: commandClosed, pageRestored: !tabs.overlayOpen });
    if (!commandInputCheck.open || !commandInputCheck.focused || !commandInputCheck.typed || !pageVisible || !navigationSubmitted || (process.env.NORTHSTAR_NAVIGATION_CHECK_URL && !navigationLoaded) || !commandClosed || tabs.overlayOpen) throw new Error('Command bar runtime check failed');
    const organizationCheck = await shell.window.webContents.executeJavaScript(`(async () => {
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
    const dailyBrowserCheck = await shell.window.webContents.executeJavaScript(`(async () => {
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
    const workspaceCheck = await shell.window.webContents.executeJavaScript(`(async () => {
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
    const closing = db.createTab(tabs.activeSpaceId, NEW_TAB_URL);
    db.updateTab(closing.id, { title: 'Close me' });
    services.publishState();
    const closeButton = `document.querySelector('.tab-row[data-motion="${closing.id}"] > .tab-actions')`;
    const closeButtonShown = await shell.window.webContents.executeJavaScript(`(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400));
      ${closeButton}?.focus();
      await new Promise((resolve) => setTimeout(resolve, 100));
      return ${closeButton}?.title === 'Close tab' && getComputedStyle(${closeButton}).opacity === '1';
    })()`);
    const closeButtonImage = await shell.window.webContents.capturePage();
    await writeFile(`${process.env.NORTHSTAR_CAPTURE_PATH!.slice(0, -captureExtension.length)}-close-tab${captureExtension}`, closeButtonImage.toPNG());
    const activeBeforeClosing = tabs.activeTabId;
    await shell.window.webContents.executeJavaScript(`${closeButton}?.click(); new Promise((resolve) => setTimeout(resolve, 200))`);
    const closeButtonCheck = {
      shown: closeButtonShown,
      archived: db.listArchivedTabs().some((tab) => tab.id === closing.id),
      notSelected: tabs.activeTabId === activeBeforeClosing
    };
    console.log('Close button diagnostics', closeButtonCheck);
    if (Object.values(closeButtonCheck).some((value) => !value)) throw new Error('Close button runtime check failed');
    if (!db.listSpaces().some((space) => space.name === 'Import hierarchy verification')) {
      db.importArcSpaces([{ name: 'Import hierarchy verification', folders: [
        { sourceId: 'import-folder', name: 'Imported folder', pinned: true, position: 1 },
        { sourceId: 'import-nested-folder', name: 'Imported nested folder', parentSourceId: 'import-folder', pinned: true, position: 0 }
      ], tabs: [
        { title: 'Imported favorite', url: 'https://example.com/', pinned: false, favorite: true, position: 0, lastActiveAt: Date.now() },
        { title: 'Imported folder tab', url: 'https://example.org/', pinned: true, favorite: false, folderSourceId: 'import-nested-folder', position: 0, lastActiveAt: Date.now() }
      ] }]);
    }
    const importedSpace = db.listSpaces().find((space) => space.name === 'Import hierarchy verification');
    const importedTabs = db.listTabs().filter((tab) => tab.spaceId === importedSpace?.id);
    const importedFolder = db.listFolders().find((folder) => folder.spaceId === importedSpace?.id && folder.name === 'Imported folder');
    const importedNestedFolder = db.listFolders().find((folder) => folder.spaceId === importedSpace?.id && folder.name === 'Imported nested folder');
    const importCheck = {
      favorite: importedTabs.some((tab) => tab.favorite),
      nestedFolder: importedNestedFolder?.parentId === importedFolder?.id,
      nestedTab: importedTabs.some((tab) => tab.folderId === importedNestedFolder?.id)
    };
    console.log('Import persistence diagnostics', importCheck);
    if (Object.values(importCheck).some((value) => !value)) throw new Error('Import persistence check failed');
    await runFullscreenCheck(services);
    await runHistorySwipeCheck(services);
    await runAdBlockChecks(services);
    const capturePath = (suffix: string) => `${process.env.NORTHSTAR_CAPTURE_PATH!.slice(0, -captureExtension.length)}-${suffix}${captureExtension}`;
    await runLinkPreviewCheck(services, capturePath);
    await runMediaCheck(services);
    await runMeetingCheck(services);
    await runCredentialChecks(services, capturePath);
    await runSettingsChecks(services, capturePath);
    await runDevToolsCheck(services);
    // Last, because it unloads and closes the other tabs too.
    await runIdleTabsCheck(services);
    console.log('Havril capture checks passed');
  }
  if (process.env.NORTHSTAR_CAPTURE_AND_QUIT === '1') app.quit();
}

/** Drive a player's own fullscreen shortcut in the right pane, then let Chromium handle Escape. */
async function runFullscreenCheck({ db, shell, tabs, permissions }: Services) {
  const server = createServer((_request, response) => {
    response.setHeader('content-type', 'text/html');
    response.end(`<!doctype html><div id="player"><video></video></div><script>
      addEventListener('keydown', event => {
        if (event.key === 'f') document.querySelector('#player').requestFullscreen();
      });
    </script>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const window = shell.window;
  const left = tabs.activeView!;
  const tab = db.createTab(tabs.activeSpaceId, NEW_TAB_URL);
  try {
    tabs.openSplit(tab.id);
    const right = tabs.view(tab.id)!;
    const page = right.webContents;
    await page.loadURL(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    page.focus();
    // Chromium may drop keys sent immediately after navigation, even after the first paint.
    await wait(500);
    const originalWindow = window.getContentBounds();
    const originalArea = tabs.contentBounds;
    const press = async (keyCode: string, event: string) => {
      const transition = once(window, event, { signal: AbortSignal.timeout(8000) });
      page.sendInputEvent({ type: 'keyDown', keyCode });
      page.sendInputEvent({ type: 'keyUp', keyCode });
      await transition.catch(() => {
        throw new Error(`Timed out waiting for ${event} (focused=${page.isFocused()}, page=${tabs.pageFullscreen}, window=${window.isFullScreen()})`);
      });
    };
    await press('f', 'enter-full-screen');
    const [width, height] = window.getContentSize();
    const bounds = right.getBounds();
    const player = await page.executeJavaScript("document.fullscreenElement?.id === 'player'");
    const filled = bounds.x === 0 && bounds.y === 0 && bounds.width === width && bounds.height === height;
    const alone = right.getVisible() && !left.getVisible() && !permissions.current;
    await press('Escape', 'leave-full-screen');
    // macOS can resize the window on exit. Keep the original margins and allow the
    // shell's ResizeObserver to catch up with the native window before checking both panes.
    const splitRestored = () => {
      const [width, height] = window.getContentSize();
      const areaWidth = originalArea.width + (width - originalWindow.width);
      const areaHeight = originalArea.height + (height - originalWindow.height);
      const first = left.getBounds();
      const second = right.getBounds();
      return first.x === originalArea.x && first.y === originalArea.y && second.y === first.y
        && first.height === areaHeight && second.height === areaHeight
        && second.x === first.x + first.width + SPLIT_GAP && second.x + second.width === first.x + areaWidth
        && Math.abs(first.width - second.width) <= 1;
    };
    for (let i = 0; i < 60 && !splitRestored(); i++) await wait(50);
    if (!splitRestored()) {
      console.error('Fullscreen split diagnostics', {
        originalWindow, originalArea, window: window.getContentBounds(), area: tabs.contentBounds,
        left: left.getBounds(), right: right.getBounds()
      });
      throw new Error('Timed out waiting for the split layout after leaving fullscreen');
    }
    const restored = left.getVisible() && right.getVisible() && !tabs.pageFullscreen
      && await page.executeJavaScript('!document.fullscreenElement');
    console.log('Fullscreen diagnostics', { player, filled, alone, restored });
    if (!player || !filled || !alone || !restored) throw new Error('Fullscreen runtime check failed');
  } finally {
    tabs.close(tab.id);
    server.close();
  }
}

/** Swipes over real pages with wheel events: back, forward, and over content that uses the swipe itself. */
async function runHistorySwipeCheck({ tabs }: Services) {
  const contents = tabs.focusedView()!.webContents;
  const page = (name: string, body = '') => `data:text/html,<title>${name}</title><body style="margin:0;height:100vh">${body}`;
  // Real pages keep themselves busy, which holds up and merges wheel events.
  const busy = '<script>setInterval(() => { const end = performance.now() + 150; while (performance.now() < end); }, 250)</script>';
  /** Swipes with the fingers to the right (1) or left (-1), with fading momentum, and returns the page that is then open. */
  const swipe = async (fingers: 1 | -1, vertical = 0) => {
    for (const size of [2, 8, 20, 35, 50, 60, ...Array.from({ length: 40 }, (_, index) => 55 * .9 ** index)]) {
      contents.sendInputEvent({ type: 'mouseWheel', x: 200, y: 200, deltaX: fingers * size, deltaY: vertical * size, hasPreciseScrollingDeltas: true, canScroll: true });
      await wait(16);
    }
    await wait(700);
    return contents.getTitle();
  };
  await contents.loadURL(page('One', busy));
  await contents.loadURL(page('Two', busy));
  await contents.loadURL(page('Three', busy));
  const back = await swipe(1);
  const backAgain = await swipe(1);
  const forward = await swipe(-1);
  const scrolling = await swipe(1, -3);
  await contents.loadURL(page('Carousel', '<div id="c" style="overflow-x:auto;height:100vh"><div style="width:9000px;height:10px"></div></div>'));
  await contents.executeJavaScript(`document.querySelector('#c').scrollLeft = 300`);
  const carousel = await swipe(1);
  const pastCarousel = await swipe(1);
  await contents.loadURL(page('Map'));
  await contents.executeJavaScript(`addEventListener('wheel', (event) => event.preventDefault(), { passive: false }); undefined`);
  const map = await swipe(1);
  const result = { back, backAgain, forward, scrolling, carousel, pastCarousel, map };
  console.log('History swipe diagnostics', result);
  const expected = { back: 'Two', backAgain: 'One', forward: 'Two', scrolling: 'Two', carousel: 'Carousel', pastCarousel: 'Two', map: 'Map' };
  if (JSON.stringify(result) !== JSON.stringify(expected)) throw new Error('History swipe check failed');
}

/** Lets time pass for real pages: they unload, come back where they were, and their tabs close in the end. */
async function runIdleTabsCheck({ db, tabs, idleTabs }: Services) {
  const page = (name: string, body = '') => `data:text/html,<title>${name}</title><body>${body}`;
  const run = (tabId: string, script: string) => tabs.view(tabId)!.webContents.executeJavaScript(script, true);
  const open = async (...urls: string[]) => {
    const { id } = tabs.create();
    for (const url of urls) await tabs.view(id)!.webContents.loadURL(url);
    return id;
  };
  const isOpen = (tabId: string) => db.listTabs().some((tab) => tab.id === tabId);
  const minutes = (count: number) => Date.now() + count * 60_000;

  const draft = await open(page('First'), page('Draft', '<textarea id="text"></textarea><div style="height:5000px"></div>'));
  await run(draft, `document.querySelector('#text').value = 'Not sent yet'; scrollTo(0, 1234)`);
  const guarded = await open(page('Guarded', `<script>addEventListener('beforeunload', (event) => event.preventDefault())</script>`));
  await run(guarded, '1');
  const pinned = await open(page('Pinned'));
  db.updateTab(pinned, { pinned: true });
  const active = await open(page('Active'));
  await wait(1000); // Chromium saves scroll positions and form text a moment later.

  idleTabs.sweep(minutes(59));
  await wait(300);
  const early = [draft, guarded, pinned, active].every((id) => tabs.view(id));
  const contents = tabs.view(draft)!.webContents;
  idleTabs.sweep(minutes(61));
  await wait(300);
  const unloaded = contents.isDestroyed() && !tabs.view(draft) && !tabs.view(pinned) && isOpen(draft);
  const kept = Boolean(tabs.view(guarded) && tabs.view(active));

  tabs.show(draft);
  await wait(1000);
  const returned = await run(draft, `[document.title, document.querySelector('#text').value, scrollY].join()`) as string;
  const canGoBack = tabs.view(draft)!.webContents.navigationHistory.canGoBack();
  tabs.show(active);

  // The first sweep unloads the page, the next one closes its tab.
  idleTabs.sweep(minutes(13 * 60));
  await wait(300);
  idleTabs.sweep(minutes(13 * 60 + 1));
  const closed = !isOpen(draft) && db.listArchivedTabs().some((tab) => tab.id === draft);
  const stayed = [guarded, pinned, active].every(isOpen);
  const result = { early, unloaded, kept, returned: returned === 'Draft,Not sent yet,1234', canGoBack, closed, stayed };
  console.log('Idle tab diagnostics', result, returned);
  if (Object.values(result).some((value) => !value)) throw new Error('Idle tab runtime check failed');
}
