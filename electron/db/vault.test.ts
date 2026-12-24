import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { CredentialVault, type SecretCipher } from './vault';

/** Stands in for macOS Keychain: AES-GCM with a key that lives only in this test. */
function testCipher(): SecretCipher {
  const key = randomBytes(32);
  return {
    encrypt: async (plain) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]);
    },
    decrypt: async (sealed) => {
      const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
      decipher.setAuthTag(sealed.subarray(12, 28));
      return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8');
    }
  };
}

test('passwords are sealed on disk and offered to the sites they belong to', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'havril-vault-test-'));
  try {
    const file = join(folder, 'credentials.sqlite');
    const vault = new CredentialVault(file, testCipher());
    const saved = await vault.saveLogin({ origin: 'https://github.com', username: 'ada', password: 'plain-text-secret-1', source: 'saved' });
    await vault.saveLogin({ origin: 'https://gist.github.com', username: 'ada.gist', password: 'second', source: 'saved' });
    await vault.saveLogin({ origin: 'https://example.com', username: 'ada', password: 'third', source: 'saved' });
    vault.close();
    const bytes = await readFile(file).then((data) => data.toString('latin1'));
    const wal = await readFile(`${file}-wal`).then((data) => data.toString('latin1'), () => '');
    assert.ok(!`${bytes}${wal}`.includes('plain-text-secret-1'), 'no password is written in the clear');

    const reopened = new CredentialVault(file, testCipher());
    assert.deepEqual(reopened.loginsFor('https://github.com').map((login) => [login.username, login.match]), [['ada', 'exact'], ['ada.gist', 'site']]);
    assert.deepEqual(reopened.loginsFor('http://github.com'), [], 'https passwords stay off http pages');
    await assert.rejects(reopened.password(saved.id), 'another key cannot open them');
    reopened.close();
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('saving again replaces the password; edits keep one password per site and username', async () => {
  const vault = new CredentialVault(':memory:', testCipher());
  const first = await vault.saveLogin({ origin: 'https://example.com', username: 'ada', password: 'one', source: 'saved' });
  const again = await vault.saveLogin({ origin: 'https://example.com', username: 'ada', password: 'two', source: 'saved' });
  assert.equal(again.id, first.id);
  assert.equal(await vault.password(first.id), 'two');
  const other = await vault.saveLogin({ origin: 'https://example.com', username: 'grace', password: 'three', source: 'saved' });
  await assert.rejects(vault.updateLogin(other.id, { username: 'ada' }), /already saved/);
  await vault.updateLogin(other.id, { password: 'four' });
  assert.equal(await vault.password(other.id), 'four');
  assert.equal(vault.login(other.id)?.username, 'grace');
});

test('importing twice changes nothing, and only newer passwords replace saved ones', async () => {
  const vault = new CredentialVault(':memory:', testCipher());
  const existing = await vault.saveLogin({ origin: 'https://example.com', username: 'ada', password: 'current', source: 'saved' });
  const old = Date.now() - 86_400_000;
  const logins = [
    { origin: 'https://example.com', username: 'ada', password: 'stale', updatedAt: old },
    { origin: 'https://github.com', username: 'ada', password: 'gh', updatedAt: old },
    { origin: 'https://github.com', username: 'ada', password: 'gh-older', updatedAt: old - 1000 }
  ];
  assert.deepEqual(await vault.importLogins(logins, 'Arc'), { added: 1, unchanged: 2 });
  assert.deepEqual(await vault.importLogins(logins, 'Arc'), { added: 0, unchanged: 3 });
  assert.equal(await vault.password(existing.id), 'current');
  const github = vault.findLogin('https://github.com', 'ada')!;
  assert.equal(await vault.password(github.id), 'gh');
  assert.equal(github.source, 'Arc');

  assert.deepEqual(await vault.importLogins([{ origin: 'https://example.com', username: 'ada', password: 'newer', updatedAt: Date.now() + 1000 }], 'Arc'), { added: 1, unchanged: 0 });
  assert.equal(await vault.password(existing.id), 'newer');
});

test('importing what Havril already has never touches the keychain', async () => {
  const cipher = testCipher();
  const calls = { encrypt: 0, decrypt: 0 };
  const counting: SecretCipher = {
    encrypt: (plain) => { calls.encrypt += 1; return cipher.encrypt(plain); },
    decrypt: (sealed) => { calls.decrypt += 1; return cipher.decrypt(sealed); }
  };
  const vault = new CredentialVault(':memory:', counting);
  const at = Date.now() - 60_000;
  const logins = [
    { origin: 'https://example.com', username: 'ada', password: 'one', updatedAt: at },
    { origin: 'https://github.com', username: 'ada', password: 'two', updatedAt: at }
  ];
  await vault.importLogins(logins, 'Arc');
  calls.encrypt = 0;
  calls.decrypt = 0;
  assert.deepEqual(await vault.importLogins(logins, 'Arc'), { added: 0, unchanged: 2 });
  assert.deepEqual(calls, { encrypt: 0, decrypt: 0 });
  // Only a newer entry is opened, to see whether it really changed.
  await vault.importLogins([{ ...logins[0], updatedAt: at + 1000 }], 'Arc');
  assert.deepEqual(calls, { encrypt: 0, decrypt: 1 });
});

test('passkeys keep their keys sealed and replace older ones for the same account', async () => {
  const vault = new CredentialVault(':memory:', testCipher());
  const base = { rpId: 'example.com', userHandle: Buffer.from('user'), userName: 'ada', algorithm: -7 };
  await vault.addPasskey({ ...base, credentialId: Buffer.from('first'), privateKey: Buffer.from('key-1') });
  await vault.addPasskey({ ...base, credentialId: Buffer.from('second'), privateKey: Buffer.from('key-2') });
  assert.deepEqual(vault.passkeysFor('example.com').map((passkey) => passkey.id), [Buffer.from('second').toString('base64url')]);
  const [created] = vault.passkeysFor('example.com');
  assert.deepEqual([created.backupEligible, created.backupState, created.signCount], [true, false, 0]);
  assert.deepEqual(await vault.passkeyKey(created.id), Buffer.from('key-2'));

  const imported = { ...base, rpId: 'github.com', credentialId: Buffer.from('imported'), privateKey: Buffer.from('key-3'), signCount: 4 };
  assert.deepEqual(await vault.importPasskeys([imported, imported], 'Bitwarden'), { added: 1, unchanged: 1 });
  const [fromImport] = vault.passkeysFor('github.com');
  assert.deepEqual([fromImport.backupEligible, fromImport.backupState, fromImport.signCount, fromImport.source], [true, true, 4, 'Bitwarden']);
  vault.recordPasskeyUse(fromImport.id, 5);
  assert.equal(vault.passkey(fromImport.id)?.signCount, 5);
});

test('sites can be set never to offer saving', () => {
  const vault = new CredentialVault(':memory:', testCipher());
  vault.neverSave('https://bank.example');
  vault.neverSave('https://bank.example');
  assert.ok(vault.isNeverSave('https://bank.example'));
  assert.deepEqual(vault.listNeverSave(), ['https://bank.example']);
  vault.allowSave('https://bank.example');
  assert.ok(!vault.isNeverSave('https://bank.example'));
});

test('the vault adopts existing encrypted logins without opening or rewriting them', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'havril-vault-upgrade-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const file = join(folder, 'credentials.sqlite');
  const cipher = testCipher();
  const sealed = await cipher.encrypt('existing-secret');
  const old = new DatabaseSync(file);
  old.exec(`CREATE TABLE logins (
    id TEXT PRIMARY KEY, origin TEXT NOT NULL, username TEXT NOT NULL, password BLOB NOT NULL,
    title TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, last_used_at INTEGER,
    times_used INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL, UNIQUE (origin, username)
  )`);
  old.prepare("INSERT INTO logins VALUES ('old', 'https://example.org', 'ada', ?, NULL, 10, 20, NULL, 0, 'Arc')").run(sealed);
  old.close();

  const locked = new CredentialVault(file, {
    encrypt: async () => assert.fail('Unexpected encryption'),
    decrypt: async () => assert.fail('Unexpected decryption')
  });
  const [metadata] = locked.listLogins();
  assert.equal(metadata.id, 'old');
  assert.equal('password' in metadata, false);
  locked.close();

  const check = new DatabaseSync(file, { readOnly: true });
  const blob = check.prepare("SELECT password FROM logins WHERE id = 'old'").get()?.password;
  assert.ok(blob instanceof Uint8Array);
  assert.deepEqual(Buffer.from(blob), sealed);
  assert.equal(check.prepare("SELECT name FROM sqlite_master WHERE name = 'tabs'").get(), undefined);
  check.close();

  const reopened = new CredentialVault(file, cipher);
  assert.equal(await reopened.password('old'), 'existing-secret');
  const saved = await reopened.saveLogin({ origin: metadata.origin, username: metadata.username, password: 'new', source: 'saved' });
  assert.equal(saved.id, 'old');
  assert.equal(saved.source, 'Arc');
  assert.equal(await reopened.password('old'), 'new');
  reopened.close();
});

test('a failed replacement keeps the previous passkey and its encrypted key', async () => {
  const vault = new CredentialVault(':memory:', testCipher());
  const original = {
    rpId: 'example.org', userHandle: Buffer.from('account'), userName: 'ada', algorithm: -7,
    credentialId: Buffer.from('original'), privateKey: Buffer.from('secret')
  };
  const collision = { ...original, rpId: 'other.example', credentialId: Buffer.from('other') };
  await vault.addPasskey(original);
  await vault.addPasskey(collision);
  await assert.rejects(vault.addPasskey({ ...original, credentialId: collision.credentialId }));
  const [metadata] = vault.passkeysFor(original.rpId);
  assert.equal('privateKey' in metadata, false);
  assert.deepEqual(await vault.passkeyKey(metadata.id), original.privateKey);
  vault.close();
});
