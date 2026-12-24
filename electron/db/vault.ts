import { randomUUID } from 'node:crypto';
import { and, desc, eq, sql } from 'drizzle-orm';
import { loginMatch, type SavedLogin, type SavedPasskey } from '../../shared/credentials';
import { openDatabase } from './connection';
import { logins, neverSave, passkeys } from './schema/credentials';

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

// Only select metadata for lists and lookups. The encrypted blobs have dedicated accessors.
const loginFields = {
  id: logins.id, origin: logins.origin, username: logins.username, title: logins.title,
  createdAt: logins.createdAt, updatedAt: logins.updatedAt, lastUsedAt: logins.lastUsedAt, source: logins.source
};

const passkeyFields = {
  id: passkeys.id, rpId: passkeys.rpId, rpName: passkeys.rpName, userHandle: passkeys.userHandle,
  userName: passkeys.userName, userDisplayName: passkeys.userDisplayName, algorithm: passkeys.algorithm,
  signCount: passkeys.signCount, backupEligible: passkeys.backupEligible, backupState: passkeys.backupState,
  createdAt: passkeys.createdAt, lastUsedAt: passkeys.lastUsedAt, source: passkeys.source
};

function toLogin(row: Pick<typeof logins.$inferSelect, keyof typeof loginFields>): SavedLogin {
  return { ...row, title: row.title || undefined, lastUsedAt: row.lastUsedAt ?? undefined };
}

function toPasskey(row: Pick<typeof passkeys.$inferSelect, keyof typeof passkeyFields>): StoredPasskey {
  return {
    ...row, rpName: row.rpName || undefined, userDisplayName: row.userDisplayName || undefined,
    lastUsedAt: row.lastUsedAt ?? undefined
  };
}

/**
 * Saved passwords and passkeys. They live in their own SQLite file, apart from browsing data, and every password and
 * private key is sealed by the cipher before it is written. Names, sites and dates stay readable so lists need no key.
 */
export class CredentialVault {
  private readonly db;

  /** `filePath` can be `:memory:` for a throwaway vault. */
  constructor(filePath: string, private readonly cipher: SecretCipher) {
    this.db = openDatabase(filePath, 'vault');
  }

  close() { this.db.$client.close(); }

  // ---- Passwords -----------------------------------------------------------------------------------------------------

  listLogins(): SavedLogin[] {
    return this.db.select(loginFields).from(logins).orderBy(logins.origin, logins.username).all().map(toLogin);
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
    const row = this.db.select(loginFields).from(logins).where(eq(logins.id, id)).get();
    return row && toLogin(row);
  }

  findLogin(origin: string, username: string) {
    const row = this.db.select(loginFields).from(logins)
      .where(and(eq(logins.origin, origin), eq(logins.username, username))).get();
    return row && toLogin(row);
  }

  async password(id: string) {
    const row = this.db.select({ password: logins.password }).from(logins).where(eq(logins.id, id)).get();
    if (!row) throw new Error('This password is no longer saved');
    return this.cipher.decrypt(row.password);
  }

  /** Saves a password, replacing the one saved for the same site and username. */
  async saveLogin(login: { origin: string; username: string; password: string; title?: string; source: string }) {
    const sealed = await this.cipher.encrypt(login.password);
    const now = Date.now();
    const row = this.db.insert(logins).values({
      id: randomUUID(), origin: login.origin, username: login.username, password: sealed, title: login.title,
      createdAt: now, updatedAt: now, lastUsedAt: now, source: login.source
    }).onConflictDoUpdate({
      target: [logins.origin, logins.username], set: { password: sealed, updatedAt: now, lastUsedAt: now }
    }).returning(loginFields).get();
    return toLogin(row);
  }

  async updateLogin(id: string, changes: { username?: string; password?: string }) {
    const login = this.login(id);
    if (!login) throw new Error('This password is no longer saved');
    if (changes.username !== undefined && changes.username !== login.username && this.findLogin(login.origin, changes.username)) {
      throw new Error(`A password for “${changes.username}” is already saved for this site`);
    }
    const sealed = changes.password !== undefined ? await this.cipher.encrypt(changes.password) : undefined;
    this.db.update(logins).set({ username: changes.username, password: sealed, updatedAt: Date.now() })
      .where(eq(logins.id, id)).run();
  }

  recordLoginUse(id: string) {
    this.db.update(logins).set({ lastUsedAt: Date.now(), timesUsed: sql`${logins.timesUsed} + 1` })
      .where(eq(logins.id, id)).run();
  }

  deleteLogin(id: string) { this.db.delete(logins).where(eq(logins.id, id)).run(); }

  /**
   * Adds imported passwords. A password Havril already has for the same site and username is replaced only by a newer
   * one, so importing twice changes nothing.
   */
  async importLogins(imported: ImportedLogin[], source: string) {
    const newest = new Map<string, ImportedLogin>();
    for (const login of imported) {
      const key = JSON.stringify([login.origin, login.username]);
      const seen = newest.get(key);
      if (!seen || (login.updatedAt ?? 0) > (seen.updatedAt ?? 0)) newest.set(key, login);
    }
    const writes: Array<{ login: ImportedLogin; existing?: SavedLogin; sealed: Buffer }> = [];
    let unchanged = imported.length - newest.size;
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
    this.db.transaction((tx) => {
      const now = Date.now();
      for (const { login, existing, sealed } of writes) {
        if (existing) {
          tx.update(logins).set({ password: sealed, updatedAt: login.updatedAt ?? now, source })
            .where(eq(logins.id, existing.id)).run();
        } else {
          tx.insert(logins).values({
            id: randomUUID(), origin: login.origin, username: login.username, password: sealed, title: login.title,
            createdAt: login.createdAt ?? now, updatedAt: login.updatedAt ?? login.createdAt ?? now, source
          }).run();
        }
      }
    }, { behavior: 'immediate' });
    return { added: writes.length, unchanged };
  }

  // ---- Sites never to offer saving for -----------------------------------------------------------------------------

  neverSave(origin: string) {
    this.db.insert(neverSave).values({ origin, addedAt: Date.now() }).onConflictDoNothing({ target: neverSave.origin }).run();
  }

  allowSave(origin: string) { this.db.delete(neverSave).where(eq(neverSave.origin, origin)).run(); }

  isNeverSave(origin: string) {
    return Boolean(this.db.select({ origin: neverSave.origin }).from(neverSave).where(eq(neverSave.origin, origin)).get());
  }

  listNeverSave() {
    return this.db.select({ origin: neverSave.origin }).from(neverSave).orderBy(neverSave.origin).all().map((row) => row.origin);
  }

  // ---- Passkeys ------------------------------------------------------------------------------------------------------

  listPasskeys(): StoredPasskey[] {
    return this.db.select(passkeyFields).from(passkeys).orderBy(passkeys.rpId, passkeys.userName).all().map(toPasskey);
  }

  passkeysFor(rpId: string): StoredPasskey[] {
    return this.db.select(passkeyFields).from(passkeys).where(eq(passkeys.rpId, rpId))
      .orderBy(desc(sql`coalesce(${passkeys.lastUsedAt}, ${passkeys.createdAt})`)).all().map(toPasskey);
  }

  passkey(id: string) {
    const row = this.db.select(passkeyFields).from(passkeys).where(eq(passkeys.id, id)).get();
    return row && toPasskey(row);
  }

  /** The passkey's private key, PKCS #8 DER. */
  async passkeyKey(id: string) {
    const row = this.db.select({ privateKey: passkeys.privateKey }).from(passkeys).where(eq(passkeys.id, id)).get();
    if (!row) throw new Error('This passkey is no longer saved');
    return Buffer.from(await this.cipher.decrypt(row.privateKey), 'base64');
  }

  /**
   * Stores a passkey Havril just made. As WebAuthn asks of authenticators, it replaces any passkey for the same site
   * and account.
   */
  async addPasskey(passkey: { credentialId: Buffer; rpId: string; rpName?: string; userHandle: Buffer; userName: string; userDisplayName?: string; algorithm: number; privateKey: Buffer }) {
    const sealed = await this.cipher.encrypt(passkey.privateKey.toString('base64'));
    const now = Date.now();
    const userHandle = passkey.userHandle.toString('base64url');
    this.db.transaction((tx) => {
      tx.delete(passkeys).where(and(eq(passkeys.rpId, passkey.rpId), eq(passkeys.userHandle, userHandle))).run();
      tx.insert(passkeys).values({
        id: passkey.credentialId.toString('base64url'), rpId: passkey.rpId, rpName: passkey.rpName || null,
        userHandle, userName: passkey.userName, userDisplayName: passkey.userDisplayName || null,
        algorithm: passkey.algorithm, privateKey: sealed, createdAt: now, lastUsedAt: now, source: 'saved'
      }).run();
    }, { behavior: 'immediate' });
  }

  hasPasskeyFor(rpId: string, userHandle: Buffer) {
    return Boolean(this.db.select({ id: passkeys.id }).from(passkeys)
      .where(and(eq(passkeys.rpId, rpId), eq(passkeys.userHandle, userHandle.toString('base64url')))).get());
  }

  recordPasskeyUse(id: string, signCount: number) {
    this.db.update(passkeys).set({ signCount, lastUsedAt: Date.now() }).where(eq(passkeys.id, id)).run();
  }

  deletePasskey(id: string) { this.db.delete(passkeys).where(eq(passkeys.id, id)).run(); }

  /**
   * Adds imported passkeys, skipping ones Havril already has. They came from a password manager that syncs them, so they
   * keep saying they are backed up: websites check that this never changes.
   */
  async importPasskeys(imported: ImportedPasskey[], source: string) {
    const writes: Array<{ passkey: ImportedPasskey; sealed: Buffer }> = [];
    const seen = new Set<string>();
    let unchanged = 0;
    for (const passkey of imported) {
      const id = passkey.credentialId.toString('base64url');
      if (seen.has(id) || this.passkey(id)) { unchanged += 1; continue; }
      seen.add(id);
      writes.push({ passkey, sealed: await this.cipher.encrypt(passkey.privateKey.toString('base64')) });
    }
    this.db.transaction((tx) => {
      const now = Date.now();
      for (const { passkey, sealed } of writes) {
        tx.insert(passkeys).values({
          id: passkey.credentialId.toString('base64url'), rpId: passkey.rpId, rpName: passkey.rpName || null,
          userHandle: passkey.userHandle.toString('base64url'), userName: passkey.userName,
          userDisplayName: passkey.userDisplayName || null, algorithm: passkey.algorithm, privateKey: sealed,
          signCount: passkey.signCount, backupState: true, createdAt: passkey.createdAt ?? now, source
        }).run();
      }
    }, { behavior: 'immediate' });
    return { added: writes.length, unchanged };
  }
}
