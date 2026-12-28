import type { FiltersEngine } from '@ghostery/adblocker';
import type { CredentialSettingsView } from '../../shared/credentials';
import type { BrowserState } from '../../shared/types';
import { Appearance } from '../browser/appearance';
import { LinkPreview } from '../browser/link-preview';
import { PageZoom } from '../browser/page-zoom';
import { PaletteOverlay } from '../browser/palette-overlay';
import { SpaceSessions } from '../browser/sessions';
import { Shell } from '../browser/shell';
import { Shortcuts } from '../browser/shortcuts';
import { SidebarOverlay } from '../browser/sidebar-overlay';
import { TabManager } from '../browser/tabs';
import type { BrowserDatabase } from '../db/database';
import type { CredentialVault } from '../db/vault';
import { AdBlocker } from '../features/adblock/adblock';
import { BrowserImports } from '../features/credentials/browser-imports';
import { UserVerifier } from '../features/credentials/keychain';
import { CredentialManager } from '../features/credentials/manager';
import { PasskeyAuthenticator } from '../features/credentials/passkeys';
import { PasswordAutofill } from '../features/credentials/passwords';
import { CredentialPrompts } from '../features/credentials/prompts';
import { attachSecurityKeyPicker } from '../features/credentials/security-keys';
import { CredentialSettingsStore } from '../features/credentials/settings';
import { Downloads } from '../features/downloads';
import { IdleTabs } from '../features/idle-tabs';
import { MiniPlayer } from '../features/mini-player/mini-player';
import { askForMediaAccess, systemAllowsMedia } from '../features/media-access';
import { PermissionPrompts } from '../features/permissions';
import { SavedMediaPermissions } from '../features/saved-media';
import { Spaces } from '../features/spaces';
import { installPageMenu } from './menu';

/**
 * Creates every part of the browser and connects them. This is the one place that knows about all of them: each part
 * receives what it needs here instead of reaching for globals. Parts declared further down are only used inside
 * callbacks, which run after everything exists.
 */
export function createServices(db: BrowserDatabase, vault: CredentialVault, filters: FiltersEngine) {
  const shell = new Shell();

  const publishState = () => {
    if (!shell.window || shell.window.isDestroyed()) return;
    const state = browserState();
    shell.window.webContents.send('browser:state', state);
    shell.sidebar.webContents.send('browser:state', state);
    preview.sendData();
  };

  /** Tells the Passwords panel to read the vault again. */
  const credentialsChanged = () => {
    for (const contents of [shell.window?.webContents, shell.sidebar?.webContents]) {
      if (contents && !contents.isDestroyed()) contents.send('vault:changed');
    }
  };

  /** Opens the Settings pop-up, which Havril's window draws. */
  const openSettings = () => {
    if (shell.window?.isDestroyed()) return;
    palette.dismiss();
    tabs.closePreview();
    shell.window.webContents.focus();
    shell.window.webContents.send('browser:palette-command', 'settings');
  };

  const permissions = new PermissionPrompts(publishState, (systemDialog) => {
    if (shell.window.isDestroyed() || (!systemDialog && !shell.window.isFocused()) || tabs.overlayOpen || palette.isOpen) return;
    return tabs.focusedView()?.webContents;
  }, askForMediaAccess, new SavedMediaPermissions(db), systemAllowsMedia);
  const credentialPrompts = new CredentialPrompts(() => {
    // These questions show in the sidebar, which a preview covers.
    if (credentialPrompts.current) tabs.keepPreview();
    publishState();
  });
  const credentialSettings = new CredentialSettingsStore(db);
  const settings = () => credentialSettings.get();
  const verifier = new UserVerifier();
  const passkeys = new PasskeyAuthenticator(vault, credentialPrompts, verifier, credentialsChanged);
  const passwords = new PasswordAutofill(vault, credentialPrompts, passkeys, settings, credentialsChanged);
  const credentials = new CredentialManager(vault, verifier, () => shell.window, settings, credentialsChanged);
  const browserImports = new BrowserImports(credentials, credentialSettings, {
    publish: publishState,
    changed: credentialsChanged,
    imported: (report) => { if (!shell.window?.isDestroyed()) shell.window.webContents.send('vault:browsers-imported', report); },
    openSettings
  });
  /** What the Settings pop-up shows. */
  const credentialSettingsView = async (): Promise<CredentialSettingsView> => ({
    settings: credentialSettings.get(), sources: await credentials.sources(), touchId: verifier.available,
    automaticImport: browserImports.automatic, lastImport: credentialSettings.lastImport, neverSave: vault.listNeverSave()
  });
  const downloads = new Downloads(db, publishState);
  const adBlocker = new AdBlocker(db, filters, publishState);
  const sessions = new SpaceSessions((spaceSession, partition) => {
    adBlocker.attach(spaceSession, partition);
    attachSecurityKeyPicker(spaceSession, () => shell.window);
    permissions.attach(spaceSession, partition);
    downloads.attach(spaceSession);
    // Chromium is still using the page during this event.
    spaceSession.on('will-download', (_event, _item, page) => { if (page) setImmediate(() => tabs.closeEmptyPreview(page)); });
  }, session => adBlocker.forget(session));
  const zoom = new PageZoom(db, () => tabs.pages(), () => { sidebar.relayout(); publishState(); });
  const appearance = new Appearance(db, shell, () => tabs.activeSpaceId);
  const preview = new LinkPreview(shell, appearance, () => permissions.current);
  const tabs = new TabManager(db, shell, zoom, sessions, preview, publishState, {
    beforeShow: () => palette.dismiss(),
    beforePreview: () => sidebar.close(false),
    spaceChanged: () => appearance.apply(),
    pageCreated: (page) => {
      permissions.watchPage(page);
      adBlocker.watch(page);
      page.on('enter-html-full-screen', () => sidebar.close(false));
      installPageMenu(page, shell.window);
    },
    pageAdded: () => sidebar.raise(),
    shown: (tabId) => void miniPlayer.exit(tabId),
    hidden: (tabId) => void miniPlayer.request(tabId),
    closing: (tabId) => miniPlayer.tabClosing(tabId),
    forget: (tabId) => miniPlayer.forget(tabId),
    input: (event, input, tabId) => {
      if (tabId !== miniPlayer.meetingTabId) return shortcuts.handle(event, input, tabId);
      // Keep call controls local to the mini-player. Closing its window must leave the call connected.
      if (input.type === 'keyDown' && (process.platform === 'darwin' ? input.meta : input.control) && input.key.toLowerCase() === 'w') {
        event.preventDefault();
        void miniPlayer.exit(tabId);
      }
    },
    mouse: (event, mouse) => sidebar.watchEdge(event, mouse)
  });
  const sidebar = new SidebarOverlay(shell, zoom, tabs);
  const palette = new PaletteOverlay(shell, db, tabs, appearance);
  const shortcuts = new Shortcuts(shell, tabs, palette, zoom, publishState, openSettings);
  const miniPlayer = new MiniPlayer(db, tabs, publishState);
  const idleTabs = new IdleTabs(db, tabs, miniPlayer, permissions);
  const spaces = new Spaces(db, shell, tabs, sessions, permissions, appearance, publishState);

  function browserState(): BrowserState {
    const contents = tabs.focusedView()?.webContents;
    return {
      spaces: db.listSpaces(), tabs: db.listTabs(), archivedTabs: db.listArchivedTabs(), folders: db.listFolders(),
      history: db.listHistory(), downloads: db.listDownloads(), permissionRequest: tabs.preview.current ? undefined : permissions.current,
      credentialPrompt: credentialPrompts.current, importOffer: browserImports.offer, findResult: tabs.findResult,
      activeSpaceId: tabs.activeSpaceId, activeTabId: tabs.activeTabId, splitTabId: tabs.splitTabId, focusedTabId: tabs.focusedTabId,
      canGoBack: contents?.navigationHistory.canGoBack() ?? false,
      canGoForward: contents?.navigationHistory.canGoForward() ?? false,
      loading: contents?.isLoading() ?? false,
      adBlock: adBlocker.status(contents),
      zoomFactor: zoom.factor,
      miniPlayerEnabled: miniPlayer.enabled, miniPlayerTabId: miniPlayer.tabId
    };
  }

  return {
    db, vault, shell, permissions, credentialPrompts, credentialSettings, credentialSettingsView, verifier, passkeys, passwords, credentials,
    browserImports, credentialsChanged, openSettings, sessions, zoom, tabs, appearance, sidebar, palette, shortcuts, miniPlayer, idleTabs, spaces, browserState,
    publishState, adBlocker
  };
}

export type Services = ReturnType<typeof createServices>;
