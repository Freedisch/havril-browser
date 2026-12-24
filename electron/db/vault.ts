import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { loginMatch, type SavedLogin, type SavedPasskey } from '../../shared/credentials';

/** Seals secrets before they reach the disk. In the app, macOS Keychain holds the key (see features/credentials). */
export interface SecretCipher {
  encrypt(plain: string): Promise<Buffer>;
  decrypt(sealed: Buffer): Promise<string>;
}

/** A password read from another browser or a file. Times are milliseconds since 1970. */
export interface ImportedLogin {
  origin: string;
  username: string;
  password: string;
  title?: string;
  createdAt?: number;
  updatedAt?: number;
}

/** A passkey read from a password manager's export. */
export interface ImportedPasskey {
  credentialId: Buffer;
  rpId: string;
  rpName?: string;
  userHandle: Buffer;
  userName: string;
  userDisplayName?: string;
  /** PKCS #8, DER. */
  privateKey: Buffer;
  algorithm: number;
  signCount: number;
  createdAt?: number;
}

/** A passkey with what signing needs, except its private key. */
export interface StoredPasskey extends SavedPasskey {
  /** base64url */
  userHandle: string;
  algorithm: number;
  signCount: number;
  backupEligible: boolean;
  backupState: boolean;
}

type Row = Record<string, string | number | null | Uint8Array>;
const optionalText = (value: unknown) => typeof value === 'string' && value ? value : undefined;
const optionalNumber = (value: unknown) => typeof value === 'number' ? value : undefined;

function toLogin(row: Row): SavedLogin {
  return {
    id: String(row.id), origin: String(row.origin), username: String(row.username), title: optionalText(row.title),
    createdAt: Number(row.created_at), updatedAt: Number(row.updated_at), lastUsedAt: optionalNumber(row.last_used_at), source: String(row.source)
  };
}

function toPasskey(row: Row): StoredPasskey {
  return {
    id: String(row.id), rpId: String(row.rp_id), rpName: optionalText(row.rp_name), userName: String(row.user_name),
    userDisplayName: optionalText(row.user_display_name), createdAt: Number(row.created_at), lastUsedAt: optionalNumber(row.last_used_at),
    source: String(row.source), userHandle: String(row.user_handle), algorithm: Number(row.algorithm), signCount: Number(row.sign_count),
    backupEligible: Boolean(row.backup_eligible), backupState: Boolean(row.backup_state)
  };
}

const LOGIN_COLUMNS = 'id, origin, username, title, created_at, updated_at, last_used_at, source';
const PASSKEY_COLUMNS = 'id, rp_id, rp_name, user_handle, user_name, user_display_name, algorithm, sign_count, backup_eligible, backup_state, created_at, last_used_at, source';

/**
 * Saved passwords and passkeys. They live in their own SQLite file, apart from browsing data, and every password and
 * private key is sealed by the cipher before it is written. Names, sites and dates stay readable so lists need no key.
 */
export class CredentialVault {
  private db: DatabaseSync;

  /** `filePath` can be `:memory:` for a throwaway vault. */
  constructor(filePath: string, private readonly cipher: SecretCipher) {
    this.db = new DatabaseSync(filePath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS logins (
        id TEXT PRIMARY KEY,
        origin TEXT NOT NULL,
        username TEXT NOT NULL,
        password BLOB NOT NULL,
        title TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        last_used_at INTEGER,
        times_used INTEGER NOT NULL DEFAULT 0,
        source TEXT NOT NULL,
        UNIQUE (origin, username)
      );
      CREATE TABLE IF NOT EXISTS passkeys (
        id TEXT PRIMARY KEY,
        rp_id TEXT NOT NULL,
        rp_name TEXT,
        user_handle TEXT NOT NULL,
        user_name TEXT NOT NULL,
        user_display_name TEXT,
        algorithm INTEGER NOT NULL,
        private_key BLOB NOT NULL,
        sign_count INTEGER NOT NULL DEFAULT 0,
        backup_eligible INTEGER NOT NULL DEFAULT 1,
        backup_state INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        last_used_at INTEGER,
        source TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS passkeys_rp_id ON passkeys(rp_id);
      CREATE TABLE IF NOT EXISTS never_save (origin TEXT PRIMARY KEY, added_at INTEGER NOT NULL);
    `);
  }

  close() { this.db.close(); }

  // ---- Passwords -----------------------------------------------------------------------------------------------------

  listLogins(): SavedLogin[] {
    return (this.db.prepare(`SELECT ${LOGIN_COLUMNS} FROM logins ORDER BY origin, username`).all() as Row[]).map(toLogin);
  }

  /** Passwords a page at `pageOrigin` may be offered: its own first, then the rest of its site, most recently used first. */
  loginsFor(pageOrigin: string) {
    return this.listLogins()
      .flatMap((login) => {
        const match = loginMatch(login.origin, pageOrigin);
        return match ? [{ ...login, match }] : [];
      })
      .sort((a, b) => Number(b.match === 'exact') - Number(a.match === 'exact') || (b.lastUsedAt ?? b.updatedAt) - (a.lastUsedAt ?? a.updatedAt));
  }

  login(id: string) {
    const row = this.db.prepare(`SELECT ${LOGIN_COLUMNS} FROM logins WHERE id = ?`).get(id) as Row | undefined;
    return row && toLogin(row);
  }

  findLogin(origin: string, username: string) {
    const row = this.db.prepare(`SELECT ${LOGIN_COLUMNS} FROM logins WHERE origin = ? AND username = ?`).get(origin, username) as Row | undefined;
    return row && toLogin(row);
  }

  async password(id: string) {
    const row = this.db.prepare('SELECT password FROM logins WHERE id = ?').get(id) as { password: Uint8Array } | undefined;
    if (!row) throw new Error('This password is no longer saved');
    return this.cipher.decrypt(Buffer.from(row.password));
  }

  /** Saves a password, replacing the one saved for the same site and username. */
  async saveLogin(login: { origin: string; username: string; password: string; title?: string; source: string }) {
    const sealed = await this.cipher.encrypt(login.password);
    const now = Date.now();
    const existing = this.findLogin(login.origin, login.username);
    if (existing) {
      this.db.prepare('UPDATE logins SET password = ?, updated_at = ?, last_used_at = ? WHERE id = ?').run(sealed, now, now, existing.id);
      return this.login(existing.id)!;
    }
    const id = randomUUID();
    this.db.prepare(`INSERT INTO logins (id, origin, username, password, title, created_at, updated_at, last_used_at, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, login.origin, login.username, sealed, login.title ?? null, now, now, now, login.source);
    return this.login(id)!;
  }

  async updateLogin(id: string, changes: { username?: string; password?: string }) {
    const login = this.login(id);
    if (!login) throw new Error('This password is no longer saved');
    if (changes.username !== undefined && changes.username !== login.username && this.findLogin(login.origin, changes.username)) {
      throw new Error(`A password for “${changes.username}” is already saved for this site`);
    }
    const sealed = changes.password !== undefined ? await this.cipher.encrypt(changes.password) : undefined;
    this.db.prepare('UPDATE logins SET username = COALESCE(?, username), password = COALESCE(?, password), updated_at = ? WHERE id = ?')
      .run(changes.username ?? null, sealed ?? null, Date.now(), id);
  }

  recordLoginUse(id: string) {
    this.db.prepare('UPDATE logins SET last_used_at = ?, times_used = times_used + 1 WHERE id = ?').run(Date.now(), id);
  }

  deleteLogin(id: string) { this.db.prepare('DELETE FROM logins WHERE id = ?').run(id); }

  /**
   * Adds imported passwords. A password Havril already has for the same site and username is replaced only by a newer
   * one, so importing twice changes nothing.
   */
  async importLogins(logins: ImportedLogin[], source: string) {
    const newest = new Map<string, ImportedLogin>();
    for (const login of logins) {
      const key = JSON.stringify([login.origin, login.username]);
      const seen = newest.get(key);
      if (!seen || (login.updatedAt ?? 0) > (seen.updatedAt ?? 0)) newest.set(key, login);
    }
    const writes: Array<{ login: ImportedLogin; existing?: SavedLogin; sealed: Buffer }> = [];
    let unchanged = logins.length - newest.size;
    for (const login of newest.values()) {
      const existing = this.findLogin(login.origin, login.username);
      if (existing) {
        // Dates first: decrypting asks the keychain, so only an import that is newer gets compared.
        if ((login.updatedAt ?? 0) <= existing.updatedAt) { unchanged += 1; continue; }
        const same = await this.password(existing.id).then((password) => password === login.password, () => false);
        if (same) { unchanged += 1; continue; }
      }
      writes.push({ login, existing, sealed: await this.cipher.encrypt(login.password) });
    }
    this.transaction(() => {
      const now = Date.now();
      for (const { login, existing, sealed } of writes) {
        if (existing) {
          this.db.prepare('UPDATE logins SET password = ?, updated_at = ?, source = ? WHERE id = ?').run(sealed, login.updatedAt ?? now, source, existing.id);
        } else {
          this.db.prepare(`INSERT INTO logins (id, origin, username, password, title, created_at, updated_at, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
            .run(randomUUID(), login.origin, login.username, sealed, login.title ?? null, login.createdAt ?? now, login.updatedAt ?? login.createdAt ?? now, source);
        }
      }
    });
    return { added: writes.length, unchanged };
  }

  // ---- Sites never to offer saving for -----------------------------------------------------------------------------

  neverSave(origin: string) {
    this.db.prepare('INSERT INTO never_save (origin, added_at) VALUES (?, ?) ON CONFLICT(origin) DO NOTHING').run(origin, Date.now());
  }

  allowSave(origin: string) { this.db.prepare('DELETE FROM never_save WHERE origin = ?').run(origin); }

  isNeverSave(origin: string) { return Boolean(this.db.prepare('SELECT 1 FROM never_save WHERE origin = ?').get(origin)); }

  listNeverSave() {
    return (this.db.prepare('SELECT origin FROM never_save ORDER BY origin').all() as Row[]).map((row) => String(row.origin));
  }

  // ---- Passkeys ------------------------------------------------------------------------------------------------------

  listPasskeys(): StoredPasskey[] {
    return (this.db.prepare(`SELECT ${PASSKEY_COLUMNS} FROM passkeys ORDER BY rp_id, user_name`).all() as Row[]).map(toPasskey);
  }

  passkeysFor(rpId: string): StoredPasskey[] {
    return (this.db.prepare(`SELECT ${PASSKEY_COLUMNS} FROM passkeys WHERE rp_id = ? ORDER BY COALESCE(last_used_at, created_at) DESC`).all(rpId) as Row[]).map(toPasskey);
  }

  passkey(id: string) {
    const row = this.db.prepare(`SELECT ${PASSKEY_COLUMNS} FROM passkeys WHERE id = ?`).get(id) as Row | undefined;
    return row && toPasskey(row);
  }

  /** The passkey's private key, PKCS #8 DER. */
  async passkeyKey(id: string) {
    const row = this.db.prepare('SELECT private_key FROM passkeys WHERE id = ?').get(id) as { private_key: Uint8Array } | undefined;
    if (!row) throw new Error('This passkey is no longer saved');
    return Buffer.from(await this.cipher.decrypt(Buffer.from(row.private_key)), 'base64');
  }

  /**
   * Stores a passkey Havril just made. As WebAuthn asks of authenticators, it replaces any passkey for the same site
   * and account.
   */
  async addPasskey(passkey: { credentialId: Buffer; rpId: string; rpName?: string; userHandle: Buffer; userName: string; userDisplayName?: string; algorithm: number; privateKey: Buffer }) {
    const sealed = await this.cipher.encrypt(passkey.privateKey.toString('base64'));
    const now = Date.now();
    this.transaction(() => {
      this.db.prepare('DELETE FROM passkeys WHERE rp_id = ? AND user_handle = ?').run(passkey.rpId, passkey.userHandle.toString('base64url'));
      this.db.prepare(`INSERT INTO passkeys (id, rp_id, rp_name, user_handle, user_name, user_display_name, algorithm, private_key, sign_count, backup_eligible, backup_state, created_at, last_used_at, source)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 1, 0, ?, ?, 'saved')`).run(
        passkey.credentialId.toString('base64url'), passkey.rpId, passkey.rpName || null, passkey.userHandle.toString('base64url'),
        passkey.userName, passkey.userDisplayName || null, passkey.algorithm, sealed, now, now);
    });
  }

  hasPasskeyFor(rpId: string, userHandle: Buffer) {
    return Boolean(this.db.prepare('SELECT 1 FROM passkeys WHERE rp_id = ? AND user_handle = ?').get(rpId, userHandle.toString('base64url')));
  }

  recordPasskeyUse(id: string, signCount: number) {
    this.db.prepare('UPDATE passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?').run(signCount, Date.now(), id);
  }

  deletePasskey(id: string) { this.db.prepare('DELETE FROM passkeys WHERE id = ?').run(id); }

  /**
   * Adds imported passkeys, skipping ones Havril already has. They came from a password manager that syncs them, so they
   * keep saying they are backed up: websites check that this never changes.
   */
  async importPasskeys(passkeys: ImportedPasskey[], source: string) {
    const writes: Array<{ passkey: ImportedPasskey; sealed: Buffer }> = [];
    const seen = new Set<string>();
    let unchanged = 0;
    for (const passkey of passkeys) {
      const id = passkey.credentialId.toString('base64url');
      if (seen.has(id) || this.passkey(id)) { unchanged += 1; continue; }
      seen.add(id);
      writes.push({ passkey, sealed: await this.cipher.encrypt(passkey.privateKey.toString('base64')) });
    }
    this.transaction(() => {
      const now = Date.now();
      for (const { passkey, sealed } of writes) {
        this.db.prepare(`INSERT INTO passkeys (id, rp_id, rp_name, user_handle, user_name, user_display_name, algorithm, private_key, sign_count, backup_eligible, backup_state, created_at, source)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`).run(
          passkey.credentialId.toString('base64url'), passkey.rpId, passkey.rpName || null, passkey.userHandle.toString('base64url'),
          passkey.userName, passkey.userDisplayName || null, passkey.algorithm, sealed, passkey.signCount, passkey.createdAt ?? now, source);
      }
    });
    return { added: writes.length, unchanged };
  }

  private transaction(work: () => void) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      work();
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
}
