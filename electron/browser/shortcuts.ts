import { devToolsShortcut, runDevTools, type DevToolsAction } from './devtools';
import { NEW_TAB_URL } from './new-tab-page';
import type { PageZoom } from './page-zoom';
import type { PaletteOverlay } from './palette-overlay';
import type { Shell } from './shell';
import type { TabManager } from './tabs';

/** Browser shortcuts, caught before the shell, a page or an overlay sees the keys. */
export class Shortcuts {
  constructor(
    private readonly shell: Shell,
    private readonly tabs: TabManager,
    private readonly palette: PaletteOverlay,
    private readonly zoom: PageZoom,
    private readonly publish: () => void,
    private readonly openSettings: () => void
  ) {}

  readonly devTools = (action: DevToolsAction, sourceTabId?: string) => {
    if (this.tabs.overlayOpen) return;
    this.palette.dismiss();
    // An undocked inspector can still have focus while its tab is in the background.
    const page = sourceTabId ? this.tabs.view(sourceTabId)
      : [...this.tabs.pages()].find(view => view.webContents.isDevToolsFocused()) ?? this.tabs.focusedView();
    if (page) runDevTools(page.webContents, action);
  };

  /** `sourceTabId` is the tab whose page had the keys, if any. */
  readonly handle = (event: Electron.Event, input: Electron.Input, sourceTabId = this.tabs.focusedTabId) => {
    const action = devToolsShortcut(input);
    if (action) {
      event.preventDefault();
      if (!input.isAutoRepeat) this.devTools(action, this.tabs.preview.current?.id ?? sourceTabId);
      return;
    }
    const primary = process.platform === 'darwin' ? input.meta && !input.control : input.control && !input.meta;
    if (this.tabs.preview.current && input.type === 'keyDown' && !input.isComposing && !input.alt && !input.shift) {
      const key = input.key.toLowerCase();
      if ((key === 'escape' && !this.tabs.pageFullscreen) || (primary && key === 'w')) {
        event.preventDefault();
        this.tabs.closePreview();
        return;
      }
      if (primary && ['enter', 'l', 'f'].includes(key)) {
        event.preventDefault();
        this.tabs.keepPreview();
        sourceTabId = this.tabs.focusedTabId;
        if (key === 'enter') return;
      }
      if (primary && (key === 't' || key === ',')) {
        this.tabs.closePreview();
        sourceTabId = this.tabs.focusedTabId;
      }
    }
    if (!primary || input.alt || input.type !== 'keyDown') return;
    const key = input.key.toLowerCase();
    if (['=', '+', '-', '0'].includes(key)) {
      event.preventDefault();
      this.zoom.change(key === '0' ? 'reset' : key === '-' ? 'out' : 'in');
      return;
    }
    if (input.shift) return;
    if (sourceTabId && !this.tabs.preview.current) this.tabs.noteFocus(sourceTabId);
    if (['l', 'f', 't', ','].includes(key)) this.tabs.exitFullscreen();
    if (this.palette.isOpen && key === 'w') { event.preventDefault(); this.palette.dismiss(); return; }
    if (this.palette.isOpen && (key === 'l' || key === 'f')) this.palette.dismiss();
    if (key === 'l') {
      event.preventDefault();
      const url = this.tabs.focusedView()?.webContents.getURL();
      this.focusAddressBar(url && url !== NEW_TAB_URL ? url : '');
    }
    if (key === 'f') {
      event.preventDefault();
      this.shell.window.webContents.focus();
      this.shell.window.webContents.send('browser:focus-find');
      this.publish();
    }
    if (key === 't') { event.preventDefault(); this.palette.show(); }
    if (key === ',') { event.preventDefault(); this.openSettings(); }
    if (key === 'w' && sourceTabId) { event.preventDefault(); this.tabs.close(sourceTabId); }
  };

  private focusAddressBar(address: string) {
    this.shell.window.webContents.focus();
    this.shell.window.webContents.send('browser:focus-command-bar', address);
  }
}
