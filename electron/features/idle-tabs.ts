import type { WebContentsView } from 'electron';
import type { BrowserTab } from '../../shared/types';
import type { TabManager } from '../browser/tabs';
import type { BrowserDatabase } from '../db/database';
import type { MiniPlayer } from './mini-player/mini-player';
import type { PermissionPrompts } from './permissions';

const MINUTE = 60_000;
/** An unused tab's page is unloaded after this long. The tab stays in the sidebar. */
export const UNLOAD_AFTER = 60 * MINUTE;
/** An unused tab closes after this long. It can be restored from the archive. */
export const CLOSE_AFTER = 12 * 60 * MINUTE;

/** Pinned tabs, favorites and tabs filed in a folder are there to be kept. */
const neverCloses = (tab: BrowserTab) => tab.pinned || tab.favorite || Boolean(tab.folderId);

/**
 * Frees the memory of tabs nobody is using. Every loaded page costs a renderer process plus a window-sized picture in
 * the GPU process, whether or not it is showing, so hiding a page is not enough: it has to be unloaded.
 */
export class IdleTabs {
  /** When a background page was last seen doing something for the user. */
  private readonly busyAt = new WeakMap<WebContentsView, number>();

  constructor(
    private readonly db: Pick<BrowserDatabase, 'listTabs'>,
    private readonly tabs: Pick<TabManager, 'activeTabId' | 'splitTabId' | 'view' | 'unload' | 'archive'>,
    private readonly miniPlayer: Pick<MiniPlayer, 'tabId'>,
    private readonly permissions: Pick<PermissionPrompts, 'mayBeInCall'>
  ) {}

  /** Call it once the last session's tabs are showing. */
  start() {
    this.sweep();
    setInterval(() => this.sweep(), MINUTE);
  }

  sweep(now = Date.now()) {
    const { activeTabId, splitTabId } = this.tabs;
    // Without a window no tab is showing, and the one the user left open must not count as unused.
    if (!activeTabId) return;
    for (const tab of this.db.listTabs()) {
      if (tab.id === activeTabId || tab.id === splitTabId) continue;
      const view = this.tabs.view(tab.id);
      if (view) {
        if (this.isBusy(tab.id, view)) this.busyAt.set(view, now);
        else if (now - Math.max(tab.lastActiveAt, this.busyAt.get(view) ?? 0) >= UNLOAD_AFTER) {
          this.tabs.unload(tab.id, () => this.busyAt.set(view, now));
        }
      // Only tabs without a page close, so one that is playing or has unsaved work never does. An imported tab brings its
      // old activity time along, so it counts from its import.
      } else if (!neverCloses(tab) && now - Math.max(tab.lastActiveAt, tab.createdAt) >= CLOSE_AFTER) {
        this.tabs.archive(tab.id);
      }
    }
  }

  private isBusy(tabId: string, { webContents }: WebContentsView) {
    return webContents.isDevToolsOpened() || webContents.isCurrentlyAudible()
      || tabId === this.miniPlayer.tabId || this.permissions.mayBeInCall(webContents);
  }
}
