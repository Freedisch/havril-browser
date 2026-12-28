import type { BrowserWindow, WebContentsView, WebFrameMain } from 'electron';
import type { BrowserDatabase } from '../../db/database';
import type { TabManager } from '../../browser/tabs';
import { floatMeeting, inMeetCall, isMeetPage } from './meeting';
import {
  ENTER_VIDEO_PICTURE_IN_PICTURE_SCRIPT,
  EXIT_VIDEO_PICTURE_IN_PICTURE_SCRIPT,
  INSPECT_VIDEO_SCRIPT,
  MINI_PLAYER_ENABLED_PREFERENCE,
  parseMiniPlayerEnabled,
  rankVideoCandidates,
  type VideoCandidateMetrics
} from './video';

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

/**
 * Shares one mini-player slot between floating meetings and Chromium's video picture-in-picture.
 * Only videos Havril moved out automatically are returned to their page on focus.
 */
export class MiniPlayer {
  /** The capture harness turns this on for its check. Use `toggle()` to change and save the setting. */
  enabled = true;
  private mainWindow?: BrowserWindow;
  private meeting?: { tabId: string; dismiss: () => void };
  private playingTabId?: string;
  private automaticTabId?: string;
  private pendingAutomatic?: { tabId: string; generation: number };
  private inFlight?: Promise<boolean>;
  private requestTabId?: string;
  private requestGeneration = 0;
  private blurTimer?: NodeJS.Timeout;

  constructor(
    private readonly db: BrowserDatabase,
    private readonly tabs: TabManager,
    private readonly publish: () => void
  ) {}

  get tabId() { return this.meeting?.tabId ?? this.playingTabId; }
  get meetingTabId() { return this.meeting?.tabId; }

  restore() {
    this.enabled = parseMiniPlayerEnabled(this.db.getPreference(MINI_PLAYER_ENABLED_PREFERENCE));
  }

  toggle() {
    this.enabled = !this.enabled;
    this.db.setPreference(MINI_PLAYER_ENABLED_PREFERENCE, String(this.enabled));
    if (!this.enabled) {
      if (this.requestTabId) this.cancel(this.requestTabId);
      void this.exit(this.meetingTabId ?? this.automaticTabId);
    }
    this.publish();
    return this.enabled;
  }

  /** Follows the window: a video moves out when it loses focus or minimizes, and back when it is focused again. */
  watch(window: BrowserWindow) {
    this.mainWindow = window;
    window.on('blur', () => {
      if (this.blurTimer) clearTimeout(this.blurTimer);
      this.blurTimer = setTimeout(() => {
        this.blurTimer = undefined;
        if (!window.isDestroyed() && !window.isFocused()) void this.requestFromVisibleTabs();
      }, 180);
    });
    window.on('minimize', () => { void this.requestFromVisibleTabs(); });
    window.on('focus', () => {
      this.clearBlurTimer();
      if (this.automaticTabId === this.tabs.activeTabId || this.automaticTabId === this.tabs.splitTabId) void this.exit(this.automaticTabId);
    });
  }

  stopWatching() {
    this.clearBlurTimer();
    this.mainWindow = undefined;
    this.meeting?.dismiss();
  }

  private clearBlurTimer() {
    if (this.blurTimer) clearTimeout(this.blurTimer);
    this.blurTimer = undefined;
  }

  /** The page itself reported entering or leaving picture-in-picture. */
  pictureInPictureChanged(tabId: string, active: boolean) {
    if (active) {
      this.meeting?.dismiss();
      this.playingTabId = tabId;
      if (this.pendingAutomatic?.tabId === tabId) this.automaticTabId = tabId;
    } else if (this.playingTabId === tabId) {
      this.playingTabId = undefined;
      if (this.automaticTabId === tabId) this.automaticTabId = undefined;
    }
    this.publish();
  }

  /** Floats an active meeting or playing video. Resolves to whether it moved. */
  request(tabId: string | undefined) {
    if (!tabId || !this.enabled || this.tabId) return Promise.resolve(false);
    // A previous tab's video inspection may still be pending during a quick switch through Meet.
    if (this.requestTabId && this.requestTabId !== tabId && isMeetPage(this.tabs.view(tabId)?.webContents)) {
      this.cancel(this.requestTabId);
    }
    if (this.inFlight) return this.inFlight;
    const generation = ++this.requestGeneration;
    this.requestTabId = tabId;
    const request = this.perform(tabId, generation).catch(() => false);
    this.inFlight = request;
    void request.finally(() => {
      if (this.inFlight === request) {
        this.inFlight = undefined;
        this.requestTabId = undefined;
      }
    });
    return request;
  }

  async requestFromVisibleTabs() {
    const { focusedTabId, activeTabId, splitTabId } = this.tabs;
    const tabIds = [...new Set([focusedTabId, activeTabId, splitTabId].filter((id): id is string => Boolean(id)))];
    for (const tabId of tabIds) {
      // Borrowing a visible meeting would leave an empty pane when the browser loses focus.
      if (isMeetPage(this.tabs.view(tabId)?.webContents)) continue;
      if (await this.request(tabId)) return true;
    }
    return false;
  }

  /** Release a borrowed meeting view synchronously before the tab manager attaches it again. */
  async exit(tabId: string | undefined) {
    if (!tabId) return false;
    this.cancel(tabId);
    if (this.meeting?.tabId === tabId) {
      this.meeting.dismiss();
      return true;
    }
    if (this.automaticTabId !== tabId) return false;
    const view = this.tabs.view(tabId);
    if (view && !view.webContents.isDestroyed()) {
      await Promise.all(view.webContents.mainFrame.framesInSubtree.map(async (frame) => {
        try { await frame.executeJavaScript(EXIT_VIDEO_PICTURE_IN_PICTURE_SCRIPT); } catch { /* Frame navigated. */ }
      }));
    }
    if (this.playingTabId === tabId) this.playingTabId = undefined;
    if (this.automaticTabId === tabId) this.automaticTabId = undefined;
    if (this.pendingAutomatic?.tabId === tabId) this.pendingAutomatic = undefined;
    this.publish();
    return true;
  }

  /** The tab navigated or its page went away: whatever it was playing is gone. */
  forget(tabId: string) {
    this.cancel(tabId);
    if (this.meeting?.tabId === tabId) this.meeting.dismiss();
    let changed = false;
    if (this.playingTabId === tabId) { this.playingTabId = undefined; changed = true; }
    if (this.automaticTabId === tabId) { this.automaticTabId = undefined; changed = true; }
    if (this.pendingAutomatic?.tabId === tabId) this.pendingAutomatic = undefined;
    if (changed) this.publish();
  }

  /** The tab is closing or moving to the archive. */
  tabClosing(tabId: string) {
    void this.exit(tabId);
    this.forget(tabId);
  }

  private isCurrent(tabId: string, generation: number) {
    return this.requestTabId === tabId && this.requestGeneration === generation;
  }

  private cancel(tabId: string) {
    if (this.requestTabId !== tabId) return;
    this.requestGeneration += 1;
    this.requestTabId = undefined;
    this.inFlight = undefined;
    if (this.pendingAutomatic?.tabId === tabId) this.pendingAutomatic = undefined;
  }

  private async perform(tabId: string, generation: number) {
    const view = this.tabs.view(tabId);
    if (!this.enabled || !view || view.webContents.isDestroyed() || this.tabId) return false;
    if (isMeetPage(view.webContents)) {
      if (!await inMeetCall(view.webContents)) return false;
      if (!this.isCurrent(tabId, generation) || this.tabId || this.tabs.view(tabId) !== view || !isMeetPage(view.webContents)
        || this.tabs.activeTabId === tabId || this.tabs.splitTabId === tabId
        || !this.mainWindow || this.mainWindow.isDestroyed()) return false;
      const dismiss = floatMeeting(this.mainWindow, view, () => {
        this.meeting = undefined;
        this.publish();
      });
      this.meeting = { tabId, dismiss };
      this.publish();
      return true;
    }
    const candidates = await rankedVideoFrames(view);
    if (!this.isCurrent(tabId, generation)) return false;
    if (candidates.some((candidate) => candidate.active)) {
      this.playingTabId = tabId;
      this.publish();
      return false;
    }
    this.pendingAutomatic = { tabId, generation };
    try {
      for (const candidate of candidates) {
        if (!this.isCurrent(tabId, generation) || (this.playingTabId && this.playingTabId !== tabId)) return false;
        try {
          const entered = await candidate.frame.executeJavaScript(ENTER_VIDEO_PICTURE_IN_PICTURE_SCRIPT, true);
          if (entered === true) {
            if (!this.isCurrent(tabId, generation)) {
              try { await candidate.frame.executeJavaScript(EXIT_VIDEO_PICTURE_IN_PICTURE_SCRIPT); } catch { /* Frame navigated. */ }
              return false;
            }
            this.playingTabId = tabId;
            this.automaticTabId = tabId;
            this.publish();
            return true;
          }
        } catch {
          // The frame may navigate between inspection and the PiP request.
        }
      }
      return false;
    } finally {
      if (this.pendingAutomatic?.tabId === tabId && this.pendingAutomatic.generation === generation) this.pendingAutomatic = undefined;
    }
  }
}
