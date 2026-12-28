// Havril's main process. This file only runs the app's lifecycle; app/services.ts builds and connects everything.
import { app, BrowserWindow, nativeTheme } from 'electron';
import { registerIpc } from './app/ipc';
import { installAppMenu } from './app/menu';
import { chooseProfile, credentialsPath, databasePath } from './app/profile';
import { createServices } from './app/services';
import { createWindow, type StartupHooks } from './app/window';
import { chromiumUserAgent } from './browser/user-agent';
import { BrowserDatabase } from './db/database';
import { CredentialVault } from './db/vault';
import { keepFiltersCurrent, loadFilters } from './features/adblock/lists';
import { keychainCipher } from './features/credentials/keychain';

chooseProfile();
// Service workers use the app fallback even when the page that registered them uses a Space's session.
app.userAgentFallback = chromiumUserAgent(app.userAgentFallback);

// Remote debugging would let another program drive Havril's own pages, which can reach saved passwords and the keychain
// access the user granted Havril. The packaged app refuses it; flip-fuses.mjs closes the Node.js ways in.
if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe'].some((name) => app.commandLine.hasSwitch(name))) app.exit(1);

let quitting: (() => void) | undefined;

app.whenReady().then(async () => {
  // The capture harness is development code: load it only for `npm run capture`.
  const capture = process.env.NORTHSTAR_CAPTURE_PATH ? await import('./dev/capture-harness.js') : undefined;
  const vault = capture ? capture.captureVault() : new CredentialVault(credentialsPath(), keychainCipher());
  const profile = app.getPath('userData');
  const services = createServices(new BrowserDatabase(databasePath()), vault, await loadFilters(profile));
  const { adBlocker } = services;
  if (!capture) keepFiltersCurrent(profile, () => adBlocker.enabled, engine => { adBlocker.engine = engine; });
  const { spaces, zoom, miniPlayer, idleTabs, appearance, permissions, credentialPrompts, browserImports, openSettings } = services;
  installAppMenu(openSettings, services.shortcuts.devTools);
  spaces.clearPendingData();
  zoom.restore();
  miniPlayer.restore();
  registerIpc(services);
  nativeTheme.on('updated', appearance.paint);
  quitting = () => {
    miniPlayer.stopWatching();
    permissions.denyPending();
    credentialPrompts.cancel();
  };

  const hooks: StartupHooks = capture ? capture.captureHooks(services) : {};
  await createWindow(services, hooks);
  // The capture run sweeps by itself, with a clock of its own.
  if (!capture) idleTabs.start();
  // Reads other browsers' keychains, so never in the capture run. Waits so the window is up when macOS asks.
  if (!capture) setTimeout(() => void browserImports.atLaunch().catch((error) => console.error('Importing from other browsers failed', error)), 3000);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) void createWindow(services); });
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
app.on('before-quit', () => quitting?.());
