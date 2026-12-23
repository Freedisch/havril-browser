import { app, Menu } from 'electron';
import { dockIcon } from '../paths';

export function installAppMenu(openSettings: () => void) {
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
    }, { role: 'editMenu' }]));
  } else Menu.setApplicationMenu(null);
}
