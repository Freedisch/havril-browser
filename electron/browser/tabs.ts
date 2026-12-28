import { randomUUID } from 'node:crypto';
import { systemPreferences, WebContentsView, type NavigationEntry, type Session, type WebContents } from 'electron';
import { PAGE_RADIUS, SPLIT_GAP } from '../../shared/layout';
import type { ContentBounds } from '../../shared/api';
import { sidewaysSwipe } from '../../shared/swipe';
import type { BrowserTab, FindResult } from '../../shared/types';
import { PAGE_PRELOAD } from '../paths';
import type { BrowserDatabase } from '../db/database';
import { attachDevTools } from './devtools';
import { LinkClick, type LinkPreview } from './link-preview';
import { NEW_TAB_URL, normalizeInput, restoredTabURL } from './new-tab-page';
import type { PageZoom } from './page-zoom';
import { spacePartition, type SpaceSessions } from './sessions';
import type { Shell } from './shell';

/**
 * What other parts of the browser need to hear about. Tabs do not import those parts; app/services.ts connects them.
 */
export interface TabHooks {
  /** Another tab is about to take the page area. */
  beforeShow(): void;
  /** A clicked link is about to cover the page area. */
  beforePreview(): void;
  /** The active Space changed. */
  spaceChanged(): void;
  /** A tab has a fresh page, before its first navigation. */
  pageCreated(contents: WebContents): void;
  /** A page view was added on top of the window's views. */
  pageAdded(): void;
  /** A tab is about to be shown. Release it from any floating window first. */
  shown(tabId: string): void;
  /** A tab left the page area, or none was showing. */
  hidden(tabId: string | undefined): void;
  /** A tab is about to close or move to the archive. */
  closing(tabId: string): void;
  /** A tab's page navigated away, or its view is going away. */
  forget(tabId: string): void;
  /** Keys pressed in a page, before the page sees them. */
  input(event: Electron.Event, input: Electron.Input, tabId: string): void;
  /** Pointer movement over a page. */
  mouse(event: Electron.Event, mouse: Electron.MouseInputEvent): void;
}

/** What an unloaded page needs to come back where it was. The entries carry its scroll position and form text. */
interface UnloadedPage {
  session: Session;
  index: number;
  entries: NavigationEntry[];
}

type Page = Pick<BrowserTab, 'id' | 'spaceId' | 'url'>;

/**
 * The open pages: one native view per loaded tab, the active tab, the optional split tab and the one with focus. Only this
 * class changes them, so it can keep them consistent.
 */
export class TabManager {
  private readonly views = new Map<string, WebContentsView>();
  private readonly openers = new WeakMap<WebContentsView, string>();
  /** Never saved to disk, because form text can be private. After a restart these tabs load their address. */
  private readonly unloaded = new Map<string, UnloadedPage>();
  private spaceId = '';
  private activeId?: string;
  private splitId?: string;
  private focusedId?: string;
  private activePage?: WebContentsView;
  private splitPage?: WebContentsView;
  private fullscreen?: { view: WebContentsView; enteredWindow: boolean };
  private bounds: ContentBounds = { x: 292, y: 52, width: 900, height: 700 };
  private overlay = false;
  private found?: FindResult;
  // Shared by all pages: a swipe's momentum carries on into the page it opened, after a pause while that page appears.
  private readonly historySwipe = sidewaysSwipe({ distance: 120, rest: 800 });
  private swipeTime = 0;
  private swipeArrived = 0;
  /** Set by the capture harness to see what the command bar asked for. */
  onNavigate?: (target: string) => void;

  constructor(
    private readonly db: BrowserDatabase,
    private readonly shell: Shell,
    private readonly zoom: PageZoom,
    private readonly sessions: SpaceSessions,
    readonly preview: LinkPreview,
    private readonly publish: () => void,
    private readonly hooks: TabHooks
  ) {}

  get activeSpaceId() { return this.spaceId; }
  get activeTabId() { return this.activeId; }
  get splitTabId() { return this.splitId; }
  get focusedTabId() { return this.focusedId; }
  get activeView() { return this.activePage; }
  get contentBounds(): Readonly<ContentBounds> { return this.bounds; }
  /** True while a dialog in the shell covers the page area, so the pages are hidden. */
  get overlayOpen() { return this.overlay; }
  get pageFullscreen() { return !!this.fullscreen; }
  get findResult() { return this.found; }

  /** At startup, before any tab shows. */
  restoreSpace(spaceId: string) { this.spaceId = spaceId; }

  /** A shortcut came from this tab, so it has focus now. */
  noteFocus(tabId: string) { this.focusedId = tabId; }

  focusedView() {
    if (this.preview.current) return this.preview.current.view;
    return this.focusedId ? this.views.get(this.focusedId) : this.activePage;
  }

  view(tabId: string) { return this.views.get(tabId); }
  pages() { return this.views.values(); }

  tabIdFor(webContentsId: number) {
    return [...this.views].find(([, view]) => view.webContents.id === webContentsId)?.[0];
  }

  // ---- Layout -------------------------------------------------------------------------------------------------------

  setContentBounds(next: ContentBounds) {
    this.bounds = { x: Math.max(0, Math.round(next.x)), y: Math.max(0, Math.round(next.y)), width: Math.max(1, Math.round(next.width)), height: Math.max(1, Math.round(next.height)) };
    this.layout();
  }

  setOverlayOpen(open: boolean) {
    if (open) this.closePreview();
    this.overlay = Boolean(open);
    if (open) this.exitFullscreen();
    this.layout();
  }

  focusPage() {
    if (!this.overlay) this.focusedView()?.webContents.focus();
  }

  /** Keep the shell's latest page bounds for when the player exits, even as the window changes size. */
  layout() {
    const { activePage, splitPage, bounds, fullscreen } = this;
    if (!activePage) return;
    activePage.setVisible(!this.overlay && (!fullscreen || fullscreen.view === activePage));
    splitPage?.setVisible(!this.overlay && (!fullscreen || fullscreen.view === splitPage));
    if (fullscreen) {
      const [width, height] = this.shell.window.getContentSize();
      fullscreen.view.setBounds({ x: 0, y: 0, width, height });
      fullscreen.view.setBorderRadius(0);
      return;
    }
    this.preview.relayout();
    if (!splitPage) {
      activePage.setBounds(bounds);
      activePage.setBorderRadius(PAGE_RADIUS);
      return;
    }
    const leftWidth = Math.floor((bounds.width - SPLIT_GAP) / 2);
    activePage.setBounds({ ...bounds, width: leftWidth });
    splitPage.setBounds({ x: bounds.x + leftWidth + SPLIT_GAP, y: bounds.y, width: bounds.width - leftWidth - SPLIT_GAP, height: bounds.height });
    activePage.setBorderRadius(PAGE_RADIUS);
    splitPage.setBorderRadius(PAGE_RADIUS);
  }

  /** A page may take over an already fullscreen browser window. Leave that window fullscreen afterwards. */
  private enterFullscreen(view: WebContentsView) {
    if (this.fullscreen || this.overlay || view !== this.focusedView()) return;
    const enteredWindow = !this.shell.window.isFullScreen();
    this.fullscreen = { view, enteredWindow };
    this.layout();
    if (enteredWindow) this.shell.window.setFullScreen(true);
  }

  private leaveFullscreen(view: WebContentsView) {
    if (this.fullscreen?.view !== view) return;
    const { enteredWindow } = this.fullscreen;
    this.fullscreen = undefined;
    this.layout();
    if (enteredWindow) this.shell.window.setFullScreen(false);
  }

  /** Switching tabs or leaving macOS fullscreen doesn't make Chromium exit the page's Fullscreen API. */
  exitFullscreen() {
    if (!this.fullscreen) return;
    const { view } = this.fullscreen;
    this.leaveFullscreen(view);
    // Use an isolated world so a page cannot override the browser's exit action.
    void view.webContents.executeJavaScriptInIsolatedWorld(1001, [
      { code: 'if (document.fullscreenElement) document.exitFullscreen()' }
    ]).catch(() => undefined); // The tab may have closed or navigated.
  }

  // ---- Link preview ------------------------------------------------------------------------------------------------

  closePreview() {
    const preview = this.preview.take();
    if (!preview) return;
    this.leaveFullscreen(preview.view);
    this.views.delete(preview.id);
    this.hooks.forget(preview.id);
    preview.view.webContents?.close();
    this.focusPage();
    this.publish();
  }

  /** A link that turned into a download leaves its preview with no page to show. */
  closeEmptyPreview(contents: WebContents) {
    if (this.preview.current?.view.webContents === contents && !contents.getURL()) this.closePreview();
  }

  keepPreview() {
    const preview = this.preview.take();
    if (!preview) return;
    const { view, id, spaceId, favicon } = preview;
    this.leaveFullscreen(view);
    // The existing page keeps its Chromium history, scroll position and any unsent form data.
    const url = view.webContents.getURL() || preview.url;
    this.db.createTab(spaceId, url, id);
    this.db.updateTab(id, { title: view.webContents.getTitle() || url, favicon });
    this.show(id);
  }

  // ---- Showing tabs -------------------------------------------------------------------------------------------------

  show(tabId: string) {
    this.hooks.beforeShow();
    const tab = this.db.listTabs().find((candidate) => candidate.id === tabId);
    if (!tab) return;
    this.closePreview();
    if (tabId !== this.focusedId) this.exitFullscreen();
    if (tab.id === this.splitId && this.splitPage) {
      this.hooks.shown(tab.id);
      this.focusedId = tab.id;
      this.splitPage.webContents.focus();
      this.publish();
      return;
    }
    if (tab.id === this.activeId && this.activePage) {
      this.hooks.shown(tab.id);
      this.focusedId = tab.id;
      this.activePage.webContents.focus();
      this.publish();
      return;
    }
    if (this.splitId && tab.spaceId !== this.spaceId) this.closeSplit();
    const now = Date.now();
    if (this.activePage && this.activeId) {
      this.hooks.hidden(this.activeId);
      this.shell.window.contentView.removeChildView(this.activePage);
      // It was in use until now, but the tab that replaces it is the more recent one.
      this.db.updateTab(this.activeId, { lastActiveAt: now - 1 });
    }
    this.activeId = tab.id;
    this.focusedId = tab.id;
    if (this.spaceId !== tab.spaceId) {
      this.spaceId = tab.spaceId;
      this.hooks.spaceChanged();
    }
    this.db.setPreference('activeSpaceId', this.spaceId);
    this.db.setPreference('activeTabId', this.activeId);
    this.db.updateTab(tab.id, { lastActiveAt: now });
    this.found = undefined;
    const page = this.views.get(tab.id) ?? this.createView(tab);
    this.activePage = page;
    this.hooks.shown(tab.id);
    this.shell.window.contentView.addChildView(page);
    this.hooks.pageAdded();
    this.layout();
    page.webContents.focus();
    this.publish();
  }

  openSplit(tabId: string) {
    const tab = this.db.listTabs().find((candidate) => candidate.id === tabId && candidate.spaceId === this.spaceId);
    if (!tab || tab.id === this.activeId) return;
    this.closePreview();
    this.exitFullscreen();
    if (this.splitPage) {
      if (this.splitId !== tab.id) this.hooks.hidden(this.splitId);
      this.shell.window.contentView.removeChildView(this.splitPage);
    }
    this.noteSplitLeft();
    this.splitId = tab.id;
    this.focusedId = tab.id;
    this.db.setPreference('splitTabId', tab.id);
    const page = this.views.get(tab.id) ?? this.createView(tab);
    this.splitPage = page;
    this.hooks.shown(tab.id);
    this.shell.window.contentView.addChildView(page);
    this.hooks.pageAdded();
    this.layout();
    page.webContents.focus();
    this.publish();
  }

  closeSplit() {
    this.closePreview();
    this.exitFullscreen();
    if (this.splitPage) {
      this.hooks.hidden(this.splitId);
      this.shell.window.contentView.removeChildView(this.splitPage);
    }
    this.noteSplitLeft();
    this.splitPage = undefined;
    this.splitId = undefined;
    this.focusedId = this.activeId;
    this.db.setPreference('splitTabId', '');
    this.layout();
    this.activePage?.webContents.focus();
    this.publish();
  }

  /** The split tab was in use until now. The active tab stays the more recent one, even if it leaves right after. */
  private noteSplitLeft() {
    if (this.splitId) this.db.updateTab(this.splitId, { lastActiveAt: Date.now() - 2 });
  }

  /** Opens what `input` names, or the start page, in a new tab of the active Space. */
  create(input = '') {
    const tab = this.db.createTab(this.spaceId, normalizeInput(input));
    this.show(tab.id);
    return tab;
  }

  close(tabId: string) { this.remove(tabId, false); }
  archive(tabId: string) { this.remove(tabId, true); }

  restore(tabId: string) {
    this.db.restoreTab(tabId);
    this.show(tabId);
  }

  /**
   * Frees the memory of a background tab's page. The tab stays, and loads where it was when it is shown again. A page
   * with unsaved work can object, as it can when a browser tab closes. Then it stays loaded and `kept` runs.
   */
  unload(tabId: string, kept: () => void) {
    const view = this.views.get(tabId);
    if (!view || view === this.activePage || view === this.splitPage) return;
    const { navigationHistory, session } = view.webContents;
    this.views.delete(tabId);
    this.unloaded.set(tabId, { session, index: navigationHistory.getActiveIndex(), entries: navigationHistory.getAllEntries() });
    view.webContents.once('will-prevent-unload', (event) => {
      // The tab was shown again or closed while its page was deciding, so this page has no tab to go back to.
      if (!this.unloaded.delete(tabId)) return event.preventDefault();
      this.views.set(tabId, view);
      kept();
    });
    view.webContents.close({ waitForBeforeUnload: true });
  }

  private remove(tabId: string, archive: boolean) {
    if (this.preview.current?.id === tabId) return this.closePreview();
    if (tabId === this.activeId || tabId === this.splitId) this.closePreview();
    this.unloaded.delete(tabId);
    const view = this.views.get(tabId);
    const openerId = view && this.openers.get(view);
    if (view) {
      this.leaveFullscreen(view);
      this.hooks.closing(tabId);
      if (view === this.activePage || view === this.splitPage) this.shell.window.contentView.removeChildView(view);
      this.views.delete(tabId);
      // Electron clears the view's webContents before reporting a script-initiated close.
      view.webContents?.close();
    }
    archive ? this.db.archiveTab(tabId) : this.db.closeTab(tabId);
    if (tabId === this.splitId) {
      this.splitPage = undefined;
      this.splitId = undefined;
      this.focusedId = this.activeId;
      this.db.setPreference('splitTabId', '');
      this.layout();
      this.activePage?.webContents.focus();
      this.publish();
      return;
    }
    if (tabId === this.activeId) {
      this.activePage = undefined;
      this.activeId = undefined;
      this.focusedId = undefined;
      if (openerId && openerId !== this.splitId && (this.views.has(openerId) || this.unloaded.has(openerId))) {
        this.show(openerId);
        return;
      }
      if (this.splitPage && this.splitId) {
        this.activePage = this.splitPage;
        this.activeId = this.splitId;
        this.focusedId = this.activeId;
        this.splitPage = undefined;
        this.splitId = undefined;
        this.db.setPreference('activeTabId', this.activeId);
        this.db.setPreference('splitTabId', '');
        this.layout();
        this.activePage.webContents.focus();
        this.publish();
        return;
      }
      const next = this.db.listTabs().find((tab) => tab.spaceId === this.spaceId);
      next ? this.show(next.id) : this.create();
    } else this.publish();
  }

  /** Closes every page of a deleted Space. `detach` also clears the page area, when another Space takes over. */
  closeSpace(spaceSession: Session, detach: boolean) {
    if (detach) {
      this.closePreview();
      if (this.fullscreen) this.leaveFullscreen(this.fullscreen.view);
      if (this.activePage) this.shell.window.contentView.removeChildView(this.activePage);
      if (this.splitPage) this.shell.window.contentView.removeChildView(this.splitPage);
      this.activePage = this.splitPage = undefined;
      this.focusedId = this.activeId = this.splitId = undefined;
    }
    for (const [tabId, view] of this.views) {
      if (view.webContents.session !== spaceSession) continue;
      this.views.delete(tabId);
      this.hooks.forget(tabId);
      view.webContents.close();
    }
    for (const [tabId, page] of this.unloaded) if (page.session === spaceSession) this.unloaded.delete(tabId);
  }

  /** The window closed: forget what was showing. Call `closeAll` once the overlays are gone too. */
  detach() {
    this.preview.take();
    this.fullscreen = undefined;
    this.activePage = this.splitPage = undefined;
    this.activeId = this.splitId = this.focusedId = undefined;
    this.found = undefined;
    this.overlay = false;
  }

  closeAll() {
    for (const [tabId, view] of this.views) {
      this.views.delete(tabId);
      this.hooks.forget(tabId);
      if (!view.webContents.isDestroyed()) view.webContents.close();
    }
  }

  // ---- The focused page ---------------------------------------------------------------------------------------------

  navigate(input: string) {
    const target = normalizeInput(input);
    this.onNavigate?.(target);
    const view = this.focusedView();
    if (view) {
      view.webContents.focus();
      void view.webContents.loadURL(target).catch(() => undefined);
    }
  }

  goBack(contents = this.focusedView()?.webContents) {
    const history = contents?.navigationHistory;
    if (history?.canGoBack()) history.goBack();
  }

  goForward(contents = this.focusedView()?.webContents) {
    const history = contents?.navigationHistory;
    if (history?.canGoForward()) history.goForward();
  }

  /**
   * Two fingers moved over a page that has no use for it. Swiping right goes back, and swiping left goes forward.
   * `elapsed` is the time since the page's last such movement. Messages from a busy page can arrive late, so their own
   * times only stand in for a page's first one.
   */
  swipe(contents: WebContents, deltaX: number, deltaY: number, elapsed?: number) {
    const now = Date.now();
    this.swipeTime += elapsed ?? now - this.swipeArrived;
    this.swipeArrived = now;
    const { step } = this.historySwipe({ deltaX, deltaY, timeStamp: this.swipeTime });
    if (!step) return;
    // Without natural scrolling, macOS reports the opposite of how the fingers moved. The setting is absent until changed.
    const natural = process.platform !== 'darwin' || systemPreferences.getUserDefault('com.apple.swipescrolldirection', 'string') !== '0';
    if ((step < 0) === natural) this.goBack(contents);
    else this.goForward(contents);
  }

  reload() { this.focusedView()?.webContents.reload(); }

  find(text: string, findNext = false, forward = true) {
    const view = this.focusedView();
    if (!view) return;
    if (!text) {
      view.webContents.stopFindInPage('clearSelection');
      this.found = undefined;
      this.publish();
      return;
    }
    view.webContents.findInPage(text, { findNext, forward });
  }

  stopFind() {
    this.focusedView()?.webContents.stopFindInPage('clearSelection');
    this.found = undefined;
    this.publish();
  }

  // ---- Page views ---------------------------------------------------------------------------------------------------

  private createView(tab: Page, popup?: WebContentsView): WebContentsView {
    const partition = spacePartition(tab.spaceId);
    this.sessions.ensure(partition);
    // The page preload runs in frames too, for sign-in forms and passkeys inside them; each frame checks which it is.
    const webPreferences = {
      partition, preload: PAGE_PRELOAD, sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: true,
      // Electron 45 advertises <usermedia>, <camera> and <microphone>, but their requests omit the device
      // types and the elements never receive a stream. Let meeting sites use their getUserMedia fallback.
      disableBlinkFeatures: 'UserMediaElement,CameraAndMicrophoneElements',
      // The tab manager owns the window transition, including when a fullscreen tab is closed or replaced.
      disableHtmlFullscreenWindowResize: true
    };
    const view = popup ?? new WebContentsView({ webPreferences });
    const contents = view.webContents;
    this.hooks.pageCreated(contents);
    contents.setZoomFactor(this.zoom.factor);
    const url = restoredTabURL(tab.url);
    const unloaded = this.unloaded.get(tab.id);
    this.unloaded.delete(tab.id);
    let returning = Boolean(unloaded?.entries.length);
    const setPageBackground = (target: string) => view.setBackgroundColor(target === NEW_TAB_URL ? '#00000000' : '#ffffff');
    setPageBackground(url);
    const link = new LinkClick();
    contents.ipc.on('browser:link-click', (_event, target: unknown) => link.remember(target));
    contents.on('did-navigate', () => link.remember(undefined));
    contents.setWindowOpenHandler(details => {
      const { url } = details;
      const previewLink = link.matches(details) && view === this.focusedView() && contents.isFocused() && !this.overlay;
      if (url !== 'about:blank' && !/^https?:\/\//i.test(url)) return { action: 'deny' };
      if (previewLink && this.preview.current?.view === view) {
        // Keep following links in the same preview. Back returns to the previous destination.
        void contents.loadURL(url, { httpReferrer: details.referrer }).catch(() => undefined);
        return { action: 'deny' };
      }
      // Adopt Chromium's child in a tab. Loading the URL ourselves loses window.opener, form POSTs and the handle
      // a sign-in page needs to navigate an initially blank popup and receive its result.
      return {
        action: 'allow',
        outlivesOpener: true,
        overrideBrowserWindowOptions: { webPreferences },
        createWindow: (options) => {
          // A sign-in popup needs a live opener even when launched from the preview.
          if (this.preview.current?.view === view) this.keepPreview();
          const child = previewLink ? { id: randomUUID(), spaceId: tab.spaceId, url } : this.db.createTab(tab.spaceId, url);
          const page = this.createView(child, new WebContentsView(options));
          this.openers.set(page, tab.id);
          if (previewLink) {
            this.exitFullscreen();
            this.hooks.beforePreview();
            this.preview.show({ ...child, view: page });
          } else this.show(child.id);
          return page.webContents;
        }
      };
    });
    contents.on('before-input-event', (event, input) => this.hooks.input(event, input, tab.id));
    contents.on('before-mouse-event', (event, mouse) => this.hooks.mouse(event, mouse));
    contents.on('enter-html-full-screen', () => this.enterFullscreen(view));
    contents.on('leave-html-full-screen', () => this.leaveFullscreen(view));
    contents.on('render-process-gone', () => this.leaveFullscreen(view));
    const focus = () => {
      // A detached page can finish loading and focus an input after its replacement is already visible.
      if (!this.preview.current && (view === this.activePage || view === this.splitPage)) this.focusedId = tab.id;
      this.found = undefined;
      this.publish();
    };
    contents.on('focus', focus);
    contents.on('devtools-focused', focus);
    attachDevTools(contents);
    contents.on('page-title-updated', (event) => { event.preventDefault(); this.updateTabFromView(tab, view); });
    contents.on('zoom-changed', (_event, direction) => this.zoom.change(direction));
    contents.on('did-navigate', (_event, target) => {
      contents.setZoomFactor(this.zoom.factor);
      setPageBackground(target);
      this.hooks.forget(tab.id);
      // Coming back to an unloaded page is not another visit.
      if (returning) this.updateTabFromView(tab, view);
      else this.recordVisit(tab, view);
      returning = false;
    });
    contents.on('did-navigate-in-page', () => this.recordVisit(tab, view));
    contents.on('did-start-loading', () => this.publish());
    contents.on('did-stop-loading', () => this.publish());
    contents.on('page-favicon-updated', (_event, favicons) => {
      if (this.preview.current?.view === view) {
        this.preview.current.favicon = favicons[0];
        return;
      }
      this.db.updateTab(tab.id, { favicon: favicons[0] }); this.publish();
    });
    contents.on('found-in-page', (_event, result) => {
      if (tab.id !== this.focusedId) return;
      this.found = { activeMatchOrdinal: result.activeMatchOrdinal, matches: result.matches };
      this.publish();
    });
    contents.on('destroyed', () => {
      this.leaveFullscreen(view);
      this.hooks.forget(tab.id);
      // window.close() destroys the page itself. Browser-initiated closes have already removed it from the map.
      if (popup && this.views.get(tab.id) === view && !this.shell.window.isDestroyed()) this.close(tab.id);
    });
    this.views.set(tab.id, view);
    if (!popup) {
      const loading = unloaded?.entries.length ? contents.navigationHistory.restore(unloaded) : contents.loadURL(url);
      void loading.catch(() => undefined);
    }
    return view;
  }

  private updateTabFromView(tab: Page, view: WebContentsView) {
    const url = view.webContents.getURL();
    const title = view.webContents.getTitle() || (url === NEW_TAB_URL ? 'New Tab' : url);
    if (this.preview.current?.view !== view) this.db.updateTab(tab.id, { url, title });
    this.db.updateLatestHistoryTitle(tab.id, url, title);
    this.publish();
  }

  private recordVisit(tab: Page, view: WebContentsView) {
    this.updateTabFromView(tab, view);
    const url = view.webContents.getURL();
    this.db.recordHistory(tab.id, url, view.webContents.getTitle() || url);
    this.publish();
  }
}
