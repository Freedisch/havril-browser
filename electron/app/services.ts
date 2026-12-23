import type { BrowserState } from '../../shared/types';
import { Appearance } from '../browser/appearance';
import { PageZoom } from '../browser/page-zoom';
import { PaletteOverlay } from '../browser/palette-overlay';
import { SpaceSessions } from '../browser/sessions';
import { Shell } from '../browser/shell';
import { Shortcuts } from '../browser/shortcuts';
import { SidebarOverlay } from '../browser/sidebar-overlay';
import { TabManager } from '../browser/tabs';
import type { BrowserDatabase } from '../db/database';
import { Downloads } from '../features/downloads';
import { MiniPlayer } from '../features/mini-player/mini-player';
import { attachPasskeyPicker } from '../features/passkeys';
import { PermissionPrompts } from '../features/permissions';
import { Spaces } from '../features/spaces';

/**
 * Creates every part of the browser and connects them. This is the one place that knows about all of them: each part
 * receives what it needs here instead of reaching for globals. Parts declared further down are only used inside
 * callbacks, which run after everything exists.
 */
export function createServices(db: BrowserDatabase) {
  const shell = new Shell();

  const publishState = () => {
    if (shell.window?.isDestroyed()) return;
    const state = browserState();
    shell.window.webContents.send('browser:state', state);
    shell.sidebar.webContents.send('browser:state', state);
  };

  const permissions = new PermissionPrompts(publishState);
  const downloads = new Downloads(db, publishState);
  const sessions = new SpaceSessions((spaceSession, partition) => {
    attachPasskeyPicker(spaceSession, () => shell.window);
    permissions.attach(spaceSession, partition);
    downloads.attach(spaceSession);
  });
  const zoom = new PageZoom(db, () => tabs.pages(), () => { sidebar.relayout(); publishState(); });
  const tabs = new TabManager(db, shell, zoom, sessions, publishState, {
    beforeShow: () => palette.dismiss(),
    spaceChanged: () => appearance.apply(),
    pageAdded: () => sidebar.raise(),
    shown: (tabId) => void miniPlayer.exit(tabId),
    hidden: (tabId) => void miniPlayer.request(tabId),
    closing: (tabId) => miniPlayer.tabClosing(tabId),
    forget: (tabId) => miniPlayer.forget(tabId),
    input: (event, input, tabId) => shortcuts.handle(event, input, tabId),
    mouse: (event, mouse) => sidebar.watchEdge(event, mouse)
  });
  const appearance = new Appearance(db, shell, () => tabs.activeSpaceId);
  const sidebar = new SidebarOverlay(shell, zoom, tabs);
  const palette = new PaletteOverlay(shell, db, tabs, appearance);
  const shortcuts = new Shortcuts(shell, tabs, palette, zoom, publishState);
  const miniPlayer = new MiniPlayer(db, tabs, publishState);
  const spaces = new Spaces(db, shell, tabs, sessions, permissions, appearance, publishState);

  function browserState(): BrowserState {
    const contents = tabs.focusedView()?.webContents;
    return {
      spaces: db.listSpaces(), tabs: db.listTabs(), archivedTabs: db.listArchivedTabs(), folders: db.listFolders(),
      history: db.listHistory(), downloads: db.listDownloads(), permissionRequest: permissions.current, findResult: tabs.findResult,
      activeSpaceId: tabs.activeSpaceId, activeTabId: tabs.activeTabId, splitTabId: tabs.splitTabId, focusedTabId: tabs.focusedTabId,
      canGoBack: contents?.navigationHistory.canGoBack() ?? false,
      canGoForward: contents?.navigationHistory.canGoForward() ?? false,
      loading: contents?.isLoading() ?? false,
      zoomFactor: zoom.factor,
      miniPlayerEnabled: miniPlayer.enabled, miniPlayerTabId: miniPlayer.tabId
    };
  }

  return { db, shell, permissions, sessions, zoom, tabs, appearance, sidebar, palette, shortcuts, miniPlayer, spaces, browserState, publishState };
}

export type Services = ReturnType<typeof createServices>;
