import { WebContentsView, type BrowserWindow, type WebContents } from 'electron';
import { RENDERER_INDEX, SHELL_PRELOAD } from '../paths';

/**
 * The browser window and the two trusted overlays kept ready above its pages. macOS can close the window and open a
 * new one, so these are replaced each time; read them from here instead of keeping your own copy.
 */
export class Shell {
  window!: BrowserWindow;
  palette!: WebContentsView;
  sidebar!: WebContentsView;
}

export type OverlayName = 'new-tab' | 'sidebar';

/** Loads Havril's renderer: the shell by default, or one overlay. */
export function loadRenderer(contents: WebContents, overlay?: OverlayName) {
  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) return contents.loadURL(overlay ? `${devUrl}/#${overlay}` : devUrl);
  return overlay ? contents.loadFile(RENDERER_INDEX, { hash: overlay }) : contents.loadFile(RENDERER_INDEX);
}

// Native page views sit above the shell DOM. The new-tab palette and the peeking sidebar are transparent, trusted
// renderers kept ready to cover them without moving, hiding or reloading them.
export function createOverlay(name: OverlayName, onInput: (event: Electron.Event, input: Electron.Input) => void) {
  const view = new WebContentsView({ webPreferences: {
    preload: SHELL_PRELOAD, contextIsolation: true, sandbox: true, nodeIntegration: false
  } });
  view.setBackgroundColor('#00000000');
  const contents = view.webContents;
  contents.on('before-input-event', onInput);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  contents.on('will-navigate', event => event.preventDefault());
  return { view, ready: loadRenderer(contents, name) };
}
