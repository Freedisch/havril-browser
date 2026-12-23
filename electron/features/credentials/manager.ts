import { app, clipboard, dialog, shell as desktop, type BrowserWindow } from 'electron';
import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { displayOrigin, type CredentialImportResult, type CredentialImportSource, type CredentialList, type CredentialSettings } from '../../../shared/credentials';
import type { CredentialVault, ImportedLogin, ImportedPasskey } from '../../db/vault';
import { loginsFromCsv } from './import-csv';
import { chromiumKey, findChromiumProfiles, readBrowserKey, readChromiumLogins, type ChromiumProfile } from './import-chromium';
import { readCredentialFile } from './import-passkeys';
import type { UserVerifier } from './keychain';

const CANCELED: CredentialImportResult = { canceled: true, passwords: 0, passkeys: 0, unchanged: 0, skipped: 0 };
/** A copied password leaves the clipboard after this long, unless something else replaced it. */
const CLIPBOARD_SECONDS = 60;

/** The Passwords panel: listing, revealing, copying, editing and importing what the vault holds. */
export class CredentialManager {
  private clipboardTimer?: NodeJS.Timeout;

  constructor(
    private readonly vault: CredentialVault,
    private readonly verifier: UserVerifier,
    private readonly window: () => BrowserWindow,
    private readonly settings: () => CredentialSettings,
    private readonly changed: () => void
  ) {}

  list(): CredentialList {
    return {
      logins: this.vault.listLogins(),
      passkeys: this.vault.listPasskeys().map(({ id, rpId, rpName, userName, userDisplayName, createdAt, lastUsedAt, source }) => ({ id, rpId, rpName, userName, userDisplayName, createdAt, lastUsedAt, source })),
      neverSave: this.vault.listNeverSave(),
      touchId: this.verifier.available && this.settings().confirmReveal
    };
  }

  /** The password, after Touch ID. Undefined if the user cancels. */
  async reveal(id: string) {
    const login = this.vault.login(id);
    if (!login || !await this.confirm(`show your password for ${displayOrigin(login.origin)}`)) return undefined;
    return this.vault.password(id);
  }

  async copy(id: string, field: 'username' | 'password') {
    const login = this.vault.login(id);
    if (!login) return false;
    if (field === 'username') { await clipboard.writeText(login.username); return true; }
    if (!await this.confirm(`copy your password for ${displayOrigin(login.origin)}`)) return false;
    const password = await this.vault.password(id);
    await clipboard.writeText(password);
    clearTimeout(this.clipboardTimer);
    this.clipboardTimer = setTimeout(() => {
      void clipboard.readText().then((text) => { if (text === password) clipboard.clear(); }, () => undefined);
    }, CLIPBOARD_SECONDS * 1000);
    return true;
  }

  async update(id: string, changes: { username?: unknown; password?: unknown }) {
    const username = typeof changes.username === 'string' ? changes.username.trim().slice(0, 256) : undefined;
    const password = typeof changes.password === 'string' && changes.password ? changes.password.slice(0, 1024) : undefined;
    await this.vault.updateLogin(id, { username, password });
    this.changed();
  }

  deleteLogin(id: string) { this.vault.deleteLogin(id); this.changed(); }
  deletePasskey(id: string) { this.vault.deletePasskey(id); this.changed(); }
  allowSaving(origin: string) { this.vault.allowSave(origin); this.changed(); }

  /** Browser profiles on this Mac with saved passwords. */
  profiles(): Promise<ChromiumProfile[]> { return findChromiumProfiles(app.getPath('appData')); }

  async sources(): Promise<CredentialImportSource[]> {
    return (await this.profiles()).map((profile) => ({ id: profile.id, browser: profile.browser.name, profile: profile.name }));
  }

  /** Copies passwords from a browser profile, or passwords and passkeys from a file the user picks. */
  async import(sourceId?: string): Promise<CredentialImportResult> {
    const result = sourceId === undefined ? await this.importFile() : await this.importBrowser(sourceId);
    if (!result.canceled) this.changed();
    return result;
  }

  private async importBrowser(sourceId: string): Promise<CredentialImportResult> {
    const profile = (await this.profiles()).find((candidate) => candidate.id === sourceId);
    if (!profile) throw new Error('That browser profile is no longer on this Mac');
    return this.importProfile(profile);
  }

  /**
   * Copies one browser profile's passwords. `keys` keeps each browser's key for the rest of a run, so importing several
   * profiles of one browser asks macOS once. `commandLine` is passed on to `readBrowserKey`.
   */
  async importProfile(profile: ChromiumProfile, { keys = new Map<string, Buffer>(), commandLine = true } = {}): Promise<CredentialImportResult> {
    let key = keys.get(profile.browser.id);
    if (!key) {
      key = chromiumKey(await readBrowserKey(profile, { commandLine }));
      keys.set(profile.browser.id, key);
    }
    const logins: ImportedLogin[] = [];
    let skipped = 0;
    for (const file of profile.files) {
      const read = await readChromiumLogins(file, key);
      logins.push(...read.logins);
      skipped += read.skipped;
    }
    if (skipped && !logins.length) {
      throw new Error(`Havril couldn’t open ${profile.browser.name}’s passwords. Export them as CSV from ${profile.browser.name} and import that file instead.`);
    }
    const { added, unchanged } = await this.vault.importLogins(logins, profile.browser.name);
    return { canceled: false, passwords: added, passkeys: 0, unchanged, skipped };
  }

  private async importFile(): Promise<CredentialImportResult> {
    const picked = await dialog.showOpenDialog(this.window(), {
      title: 'Import passwords and passkeys', buttonLabel: 'Import', properties: ['openFile'],
      message: 'Choose a CSV export of passwords, or a passkey export from Bitwarden (JSON), KeePassXC (.passkey) or another password manager (CXF).',
      filters: [{ name: 'Passwords and passkeys', extensions: ['csv', 'json', 'passkey', 'cxf'] }]
    });
    const file = picked.filePaths[0];
    if (picked.canceled || !file) return CANCELED;
    const text = await readFile(file, 'utf8');
    let logins: ImportedLogin[] = [];
    let passkeys: ImportedPasskey[] = [];
    let skipped = 0;
    let source = 'CSV file';
    if (extname(file).toLowerCase() === '.csv' || !/^\s*[[{]/.test(text.replace(/^\uFEFF/, ''))) {
      ({ logins, skipped } = loginsFromCsv(text));
    } else {
      const read = readCredentialFile(text);
      ({ logins, passkeys, skipped } = read);
      source = read.format;
    }
    if (!logins.length && !passkeys.length) throw new Error('Havril found no passwords or passkeys it can use in this file.');
    const savedLogins = await this.vault.importLogins(logins, source);
    const savedPasskeys = await this.vault.importPasskeys(passkeys, source);
    await this.offerToTrash(file);
    return { canceled: false, passwords: savedLogins.added, passkeys: savedPasskeys.added, unchanged: savedLogins.unchanged + savedPasskeys.unchanged, skipped, file };
  }

  /** Exports hold passwords and keys in the clear, so offer to throw the file away once Havril has them. */
  private async offerToTrash(file: string) {
    const window = this.window();
    if (window.isDestroyed()) return;
    const { response } = await dialog.showMessageBox(window, {
      type: 'question', message: `Move “${basename(file)}” to the Trash?`,
      detail: 'Havril has imported it. The file holds your passwords without encryption, so anyone who opens it can read them.',
      buttons: ['Move to Trash', 'Keep File'], defaultId: 0, cancelId: 1, noLink: true
    });
    if (response === 0) await desktop.trashItem(file).catch((error) => console.error('Moving the import file to the Trash failed', error));
  }

  private async confirm(reason: string) {
    if (!this.settings().confirmReveal) return true;
    try {
      await this.verifier.verifyRecently(reason);
      return true;
    } catch {
      return false;
    }
  }
}
