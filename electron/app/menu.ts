import { app, Menu, type BrowserWindow, type WebContents } from 'electron';
import type { DevToolsAction } from '../browser/devtools';
import { dockIcon } from '../paths';

export function installAppMenu(openSettings: () => void, devTools: (action: DevToolsAction) => void) {
  if (process.platform === 'darwin') {
    if (!app.isPackaged) app.dock?.setIcon(dockIcon());
    Menu.setApplicationMenu(Menu.buildFromTemplate([{
      label: app.name,
      submenu: [
        { role: 'about' }, { type: 'separator' },
        // Shortcuts.handle catches ⌘, first wherever Havril has focus; the accelerator labels the item.
        { label: 'Settings…', accelerator: 'CommandOrControl+,', click: openSettings }, { type: 'separator' },
        { role: 'services' }, { type: 'separator' },
        { role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' },
        { role: 'quit' }
      ]
    }, { role: 'editMenu' }, {
      label: 'View',
      submenu: [{
        label: 'Developer',
        submenu: [
          { label: 'Developer Tools', accelerator: 'Command+Option+I', click: () => devTools('toggle') },
          { label: 'JavaScript Console', accelerator: 'Command+Option+J', click: () => devTools('console') },
          { label: 'Inspect Element', accelerator: 'Command+Option+C', click: () => devTools('inspect') }
        ]
      }]
    }]));
  } else Menu.setApplicationMenu(null);
}

/** Keep the click coordinates and the page that received them together, even in split view. */
export function installPageMenu(page: WebContents, window: BrowserWindow) {
  page.on('context-menu', (event, { x, y }) => {
    event.preventDefault();
    Menu.buildFromTemplate([{
      label: 'Inspect',
      click: () => { if (!page.isDestroyed()) page.inspectElement(x, y); }
    }]).popup({ window });
  });
}
