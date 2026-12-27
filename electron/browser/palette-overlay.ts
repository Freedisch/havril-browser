import type { WebContents } from 'electron';
import { resolveNavigationInput } from '../../shared/navigation';
import { paletteTabs, type PaletteAction, type PaletteData } from '../../shared/tab-palette';
import type { BrowserDatabase } from '../db/database';
import type { Appearance } from './appearance';
import { runDevTools } from './devtools';
import type { Shell } from './shell';
import type { TabManager } from './tabs';

/** The new-tab palette (⌘T): a trusted overlay that covers the whole window while it is open. */
export class PaletteOverlay {
  private open = false;

  constructor(
    private readonly shell: Shell,
    private readonly db: BrowserDatabase,
    private readonly tabs: TabManager,
    private readonly appearance: Appearance
  ) {}

  get isOpen() { return this.open; }

  owns(contents: WebContents) { return contents === this.shell.palette.webContents; }

  show() {
    if (this.tabs.overlayOpen || this.open) return;
    this.tabs.closePreview();
    this.open = true;
    this.layout();
    this.shell.window.contentView.addChildView(this.shell.palette);
    this.shell.palette.webContents.focus();
    this.sendData();
  }

  dismiss() {
    if (!this.open) return;
    this.open = false;
    this.shell.window.contentView.removeChildView(this.shell.palette);
    this.shell.palette.webContents.send('browser:new-tab', null);
    this.tabs.focusedView()?.webContents.focus();
  }

  /** The palette closed, perhaps with something to do. */
  finish(action?: PaletteAction) {
    this.dismiss();
    if (!action) return;
    if (action.kind === 'command') {
      if (action.command === 'devtools') {
        const page = this.tabs.focusedView();
        if (page) runDevTools(page.webContents, 'toggle');
        return;
      }
      this.shell.window.webContents.send('browser:palette-command', action.command);
      return;
    }
    if (action.kind === 'open') {
      const url = resolveNavigationInput(action.input);
      if (!url) return;
      const tab = this.db.createTab(this.tabs.activeSpaceId, url);
      if (action.split) this.tabs.openSplit(tab.id);
      else this.tabs.show(tab.id);
      return;
    }
    if (action.split) this.tabs.openSplit(action.id);
    else this.tabs.show(action.id);
  }

  sendData() {
    const data: PaletteData = {
      tabs: paletteTabs(this.db.listTabs(), this.tabs.activeSpaceId),
      activeTabId: this.tabs.activeTabId, focusedTabId: this.tabs.focusedTabId,
      sidebarWidth: this.tabs.contentBounds.x, theme: this.appearance.theme()
    };
    this.shell.palette.webContents.send('browser:new-tab', data);
  }

  /** After a resize. */
  relayout() {
    if (this.open) this.layout();
  }

  /** The window closed. */
  reset() { this.open = false; }

  private layout() {
    const [width, height] = this.shell.window.getContentSize();
    this.shell.palette.setBounds({ x: 0, y: 0, width, height });
  }
}
