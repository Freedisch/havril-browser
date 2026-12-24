import { execFile } from 'node:child_process';
import { createDecipheriv, pbkdf2Sync } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { webOrigin } from '../../../shared/credentials';
import type { ImportedLogin } from '../../db/vault';
import { nativeKeychain, type KeychainError } from './native-keychain';

// Copies saved passwords from Chromium browsers on macOS. Each browser seals them with a key kept in the login
// keychain, so macOS asks the user before Havril can read it. Browser files are copied first and never changed.

interface ChromiumBrowser {
  id: string;
  name: string;
  /** Under ~/Library/Application Support. */
  folder: string;
  /** The keychain item that holds the browser's key. */
  keychainService: string;
  keychainAccount: string;
}

const BROWSERS: ChromiumBrowser[] = [
  { id: 'arc', name: 'Arc', folder: 'Arc/User Data', keychainService: 'Arc Safe Storage', keychainAccount: 'Arc' },
  { id: 'chrome', name: 'Google Chrome', folder: 'Google/Chrome', keychainService: 'Chrome Safe Storage', keychainAccount: 'Chrome' },
  { id: 'brave', name: 'Brave', folder: 'BraveSoftware/Brave-Browser', keychainService: 'Brave Safe Storage', keychainAccount: 'Brave' },
  { id: 'edge', name: 'Microsoft Edge', folder: 'Microsoft Edge', keychainService: 'Microsoft Edge Safe Storage', keychainAccount: 'Microsoft Edge' },
  { id: 'vivaldi', name: 'Vivaldi', folder: 'Vivaldi', keychainService: 'Vivaldi Safe Storage', keychainAccount: 'Vivaldi' },
  { id: 'opera', name: 'Opera', folder: 'com.operasoftware.Opera', keychainService: 'Opera Safe Storage', keychainAccount: 'Opera' },
  { id: 'chromium', name: 'Chromium', folder: 'Chromium', keychainService: 'Chromium Safe Storage', keychainAccount: 'Chromium' }
];

/** Saved passwords live in the profile's own store and, when signed in to sync, in a second one for the account. */
const LOGIN_FILES = ['Login Data', 'Login Data For Account'];

export interface ChromiumProfile {
  /** `<browser>:<profile folder>`, safe to send to the renderer and back. */
  id: string;
  browser: ChromiumBrowser;
  /** The name the browser shows for the profile. */
  name: string;
  files: string[];
}

const exists = (path: string) => stat(path).then((info) => info.isFile() && info.size > 0, () => false);

/** Browser profiles on this Mac that have saved passwords. `appData` is ~/Library/Application Support. */
export async function findChromiumProfiles(appData: string): Promise<ChromiumProfile[]> {
  const profiles: ChromiumProfile[] = [];
  for (const browser of BROWSERS) {
    const root = join(appData, browser.folder);
    let names: Record<string, string> = {};
    try {
      const localState = JSON.parse(await readFile(join(root, 'Local State'), 'utf8'));
      const cache = localState?.profile?.info_cache ?? {};
      names = Object.fromEntries(Object.entries(cache).map(([folder, info]) => [folder, String((info as { name?: unknown })?.name ?? folder)]));
    } catch {
      // Opera keeps its profile at the top of its folder, without a list.
    }
    const folders = Object.keys(names).length ? Object.keys(names) : ['Default', ''];
    for (const folder of folders) {
      // Arc keeps an internal profile for its own pages.
      if (names[folder]?.startsWith('__ARC_')) continue;
      const files = [];
      for (const file of LOGIN_FILES) if (await exists(join(root, folder, file))) files.push(join(root, folder, file));
      if (!files.length) continue;
      profiles.push({ id: `${browser.id}:${folder}`, browser, name: names[folder] ?? (folder || browser.name), files });
    }
  }
  return profiles;
}

/** How a browser key read went wrong, so automatic imports can tell a "Deny" from other failures. */
export class BrowserKeyError extends Error {
  constructor(message: string, readonly reason: 'denied' | 'missing' | 'unavailable' | 'failed') { super(message); }
}

/**
 * Asks macOS for the browser's key. macOS shows its own prompt, naming Havril, and the user can deny it.
 * `commandLine` allows Apple's `security` tool when Havril's own keychain module wasn't built. Automatic imports never
 * use it: "Always Allow" given to `security` would let any program read the key through it.
 */
export async function readBrowserKey(profile: ChromiumProfile, { commandLine = true } = {}): Promise<string> {
  const { keychainService, keychainAccount, name } = profile.browser;
  const missing = () => new BrowserKeyError(`${name} has no key in your keychain, so its passwords can’t be read. Export them as CSV from ${name} instead.`, 'missing');
  const keychain = nativeKeychain();
  if (keychain) {
    try {
      const secret = await keychain.readPassword(keychainService, keychainAccount) ?? await keychain.readPassword(keychainService, null);
      if (!secret) throw missing();
      return secret;
    } catch (error) {
      if (error instanceof BrowserKeyError) throw error;
      const code = (error as KeychainError).code;
      if (code === 'canceled' || code === 'denied') throw new BrowserKeyError(`macOS didn’t let Havril read ${name}’s passwords.`, 'denied');
      throw new BrowserKeyError(code === 'locked'
        ? `Your keychain is locked, so Havril couldn’t read ${name}’s passwords.`
        : `Havril couldn’t read ${name}’s key from your keychain.`, 'failed');
    }
  }
  if (!commandLine) throw new BrowserKeyError('Automatic import needs Havril’s keychain module, which this build doesn’t have.', 'unavailable');
  const lookup = (args: string[]) => new Promise<string>((resolve, reject) => {
    execFile('/usr/bin/security', ['find-generic-password', '-w', '-s', keychainService, ...args], { timeout: 120_000 }, (error, stdout) => {
      if (error) reject(error);
      else resolve(stdout.replace(/\n$/, ''));
    });
  });
  // `security` exits with 44 when there is no such item. Only then is it worth asking again without the account.
  return lookup(['-a', keychainAccount]).catch((error: { code?: number }) => error.code === 44 ? lookup([]) : Promise.reject(error)).catch((error: { code?: number }) => {
    throw error.code === 44 ? missing()
      : new BrowserKeyError(`Havril couldn’t unlock ${name}’s passwords. Choose Allow when macOS asks, or export them as CSV from ${name}.`, 'denied');
  });
}

/** Chromium on macOS derives its AES key from the keychain secret with fixed salt and rounds. */
export function chromiumKey(secret: string) {
  return pbkdf2Sync(secret, 'saltysalt', 1003, 16, 'sha1');
}

/** Opens a value Chromium sealed with "v10": AES-128-CBC with an IV of 16 spaces. */
export function decryptChromiumValue(value: Uint8Array, key: Buffer) {
  const data = Buffer.from(value);
  if (data.subarray(0, 3).toString('latin1') !== 'v10') return undefined;
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
    return Buffer.concat([decipher.update(data.subarray(3)), decipher.final()]).toString('utf8');
  } catch {
    return undefined;
  }
}

/** Chromium counts microseconds from 1601, which outgrows a JavaScript number, so SQLite hands them over as BigInts. */
const fromChromiumTime = (value: unknown) => {
  if (typeof value !== 'bigint' || value <= 0n) return undefined;
  return Number(value / 1000n) - 11_644_473_600_000;
};

/** Reads one `Login Data` file. Rows that don't open with the key, or are not for websites, count as skipped. */
export async function readChromiumLogins(file: string, key: Buffer) {
  const folder = await mkdtemp(join(tmpdir(), 'havril-import-'));
  const copy = join(folder, 'Login Data');
  try {
    await copyFile(file, copy);
    const db = new DatabaseSync(copy, { readOnly: true });
    try {
      const columns = new Set((db.prepare("SELECT name FROM pragma_table_info('logins')").all() as Array<{ name: string }>).map((column) => column.name));
      const modified = columns.has('date_password_modified') ? 'date_password_modified' : 'date_created';
      const query = db.prepare(`SELECT origin_url, signon_realm, username_value, password_value, date_created, ${modified} AS modified
        FROM logins WHERE blacklisted_by_user = 0`);
      query.setReadBigInts(true);
      const rows = query.all() as Array<Record<string, unknown>>;
      const logins: ImportedLogin[] = [];
      let skipped = 0;
      for (const row of rows) {
        const origin = webOrigin(String(row.signon_realm || row.origin_url || ''));
        const password = row.password_value instanceof Uint8Array ? decryptChromiumValue(row.password_value, key) : undefined;
        if (!origin || !password) { skipped += 1; continue; }
        const createdAt = fromChromiumTime(row.date_created);
        logins.push({ origin, username: String(row.username_value ?? ''), password, createdAt, updatedAt: fromChromiumTime(row.modified) ?? createdAt });
      }
      return { logins, skipped };
    } finally {
      db.close();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
}
