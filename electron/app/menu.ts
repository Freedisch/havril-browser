import { app, Menu } from 'electron';
import { dockIcon } from '../paths';

export function installAppMenu() {
  if (process.platform === 'darwin') {
    if (!app.isPackaged) app.dock?.setIcon(dockIcon());
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }]));
  } else Menu.setApplicationMenu(null);
}
