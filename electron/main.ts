// Havril's main process. This file only runs the app's lifecycle; app/services.ts builds and connects everything.
import { app, BrowserWindow, nativeTheme } from 'electron';
import { registerIpc } from './app/ipc';
import { installAppMenu } from './app/menu';
import { chooseProfile, databasePath } from './app/profile';
import { createServices } from './app/services';
import { createWindow, type StartupHooks } from './app/window';
import { BrowserDatabase } from './db/database';

chooseProfile();

let quitting: (() => void) | undefined;

app.whenReady().then(async () => {
  installAppMenu();
  const services = createServices(new BrowserDatabase(databasePath()));
  const { spaces, zoom, miniPlayer, appearance, permissions } = services;
  spaces.clearPendingData();
  zoom.restore();
  miniPlayer.restore();
  registerIpc(services);
  nativeTheme.on('updated', appearance.paint);
  quitting = () => {
    miniPlayer.stopWatching();
    permissions.denyPending();
  };

  // The capture harness is development code: load it only for `npm run capture`.
  const hooks: StartupHooks = process.env.NORTHSTAR_CAPTURE_PATH
    ? (await import('./dev/capture-harness.js')).captureHooks(services)
    : {};
  await createWindow(services, hooks);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow(services); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => quitting?.());
