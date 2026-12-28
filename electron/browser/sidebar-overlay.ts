import { screen, type WebContents } from 'electron';
import { sidebarWidth, TOOLBAR_BOTTOM } from '../../shared/layout';
import { PEEK_CLOSE_DELAY, PEEK_OPEN_DELAY, PEEK_SLIDE_DURATION, pointerHoldsSidebar } from '../../shared/sidebar-peek';
import type { PageZoom } from './page-zoom';
import type { Shell } from './shell';
import type { TabManager } from './tabs';

/** While the sidebar is hidden, pointing at the window's left edge slides it over the pages until the pointer leaves. */
export class SidebarOverlay {
  private collapsed = false;
  private peeking = false;
  private peekTimer?: NodeJS.Timeout;
  private slideTimer?: NodeJS.Timeout;

  constructor(
    private readonly shell: Shell,
    private readonly zoom: PageZoom,
    private readonly tabs: TabManager
  ) {}

  owns(contents: WebContents) { return contents === this.shell.sidebar.webContents; }

  setCollapsed(collapsed: boolean) {
    this.collapsed = Boolean(collapsed);
    if (!this.collapsed) this.close(false);
  }

  /** After a resize or zoom. */
  relayout() {
    if (this.peeking) this.layout();
  }

  /** A page that was just added covers the peeking sidebar. */
  raise() {
    if (this.peeking) this.shell.window.contentView.addChildView(this.shell.sidebar);
  }

  /** The sidebar slides away unless something is about to take its place. */
  close(slide = true) {
    clearInterval(this.peekTimer);
    this.peekTimer = undefined;
    if (!this.peeking) return;
    this.peeking = false;
    if (this.shell.window.isDestroyed()) return;
    if (this.shell.sidebar.webContents.isFocused()) this.tabs.focusedView()?.webContents.focus();
    this.shell.sidebar.webContents.send('browser:sidebar-peek', false, slide);
    // Leave time to draw the sidebar gone. Otherwise its last picture flashes when it next opens.
    this.slideTimer = setTimeout(() => {
      if (!this.shell.window.isDestroyed()) this.shell.window.contentView.removeChildView(this.shell.sidebar);
    }, (slide ? PEEK_SLIDE_DURATION : 0) + 50);
  }

  /** The window closed. */
  reset() {
    clearInterval(this.peekTimer);
    clearTimeout(this.slideTimer);
    this.peekTimer = undefined;
    this.peeking = false;
  }

  // Pages are native views that take the pointer from the shell, so both report it here. Once it is at the edge, follow
  // it on screen: it can leave the window, or cross between views, without another event.
  readonly watchEdge = (_event: Electron.Event, mouse: Electron.MouseInputEvent) => {
    if (!this.collapsed || this.tabs.overlayOpen || this.tabs.pageFullscreen || this.tabs.preview.current || this.peekTimer) return;
    if (mouse.type !== 'mouseMove' && mouse.type !== 'mouseLeave') return;
    // A move with a button down is a drag, such as selecting text. Electron reports "none" otherwise, which its types omit.
    if (['left', 'middle', 'right'].includes(mouse.button ?? '') || !this.pointerAtSidebar()) return;
    let changingSince: number | undefined = Date.now();
    this.peekTimer = setInterval(() => {
      if (this.pointerAtSidebar() === this.peeking) {
        changingSince = undefined;
        if (!this.peeking) this.close();
        return;
      }
      changingSince ??= Date.now();
      if (Date.now() - changingSince < (this.peeking ? PEEK_CLOSE_DELAY : PEEK_OPEN_DELAY)) return;
      changingSince = undefined;
      if (this.peeking) this.close();
      else this.open();
    }, 40);
  };

  private layout() {
    const [width, height] = this.shell.window.getContentSize();
    this.shell.sidebar.setBounds({ x: 0, y: TOOLBAR_BOTTOM, width: sidebarWidth(width, this.zoom.factor), height: Math.max(1, height - TOOLBAR_BOTTOM) });
  }

  private open() {
    this.peeking = true;
    clearTimeout(this.slideTimer);
    this.layout();
    this.shell.window.contentView.addChildView(this.shell.sidebar);
    this.shell.sidebar.webContents.send('browser:sidebar-peek', true, true);
  }

  private pointerAtSidebar() {
    const { window, sidebar } = this.shell;
    return window.isFocused() && pointerHoldsSidebar(screen.getCursorScreenPoint(), window.getContentBounds(), sidebar.getBounds().width, this.peeking);
  }
}
