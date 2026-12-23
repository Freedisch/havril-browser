import assert from 'node:assert/strict';
import { createCipheriv, createPrivateKey, generateKeyPairSync, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { loginsFromCsv, parseCsv } from './import-csv';
import { chromiumKey, decryptChromiumValue, findChromiumProfiles, readChromiumLogins } from './import-chromium';
import { readCredentialFile } from './import-passkeys';
import { EDDSA, ES256, getAssertion } from './webauthn';

test('CSV fields may hold quotes, commas and line breaks', () => {
  assert.deepEqual(parseCsv('\uFEFFa,b\r\n"x, ""y""","line\nbreak"\n\n'), [['a', 'b'], ['x, "y"', 'line\nbreak']]);
});

test('password exports from browsers and password managers import', () => {
  const chrome = loginsFromCsv('name,url,username,password,note\ngithub.com,https://github.com/login,ada,s3cret,\nApp,android://abc@com.app/,ada,x,\n');
  assert.deepEqual(chrome.logins.map(({ origin, username, password }) => ({ origin, username, password })), [{ origin: 'https://github.com', username: 'ada', password: 's3cret' }]);
  assert.equal(chrome.skipped, 1, 'app passwords have no website');

  const safari = loginsFromCsv('Title,URL,Username,Password,Notes,OTPAuth\nExample,https://accounts.example.com/,grace,"pa,ss",,\n');
  assert.equal(safari.logins[0].origin, 'https://accounts.example.com');
  assert.equal(safari.logins[0].password, 'pa,ss');
  assert.equal(safari.logins[0].title, 'Example');

  const firefox = loginsFromCsv('"url","username","password","httpRealm","formActionOrigin","guid","timeCreated","timeLastUsed","timePasswordChanged"\n"https://example.org","linus","pw",,"https://example.org","{1}","1700000000000","1700000000000","1710000000000"\n');
  assert.equal(firefox.logins[0].updatedAt, 1710000000000);

  const bitwarden = loginsFromCsv('folder,favorite,type,name,notes,fields,reprompt,login_uri,login_username,login_password,login_totp\n,,login,Two sites,,,,"https://a.example.com,https://b.example.net",ken,pw,\n,,note,A note,text,,,,,,\n');
  assert.deepEqual(bitwarden.logins.map((login) => login.origin), ['https://a.example.com', 'https://b.example.net']);
  assert.equal(bitwarden.skipped, 1);

  const onePassword = loginsFromCsv('Title,Url,Username,Password,OTPAuth,Favorite,Archived,Tags,Notes\nShop,shop.example,barbara,pw,,,,,\n');
  assert.equal(onePassword.logins[0].origin, 'https://shop.example', 'addresses without a scheme are https');

  assert.throws(() => loginsFromCsv('a,b\n1,2\n'), /no website and password columns/);
});

test('passwords from Chromium browsers open with the browser\'s key', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'havril-chromium-test-'));
  try {
    const appData = join(folder, 'Application Support');
    const arc = join(appData, 'Arc', 'User Data');
    await mkdir(join(arc, 'Default'), { recursive: true });
    await mkdir(join(arc, 'Profile 2'), { recursive: true });
    await writeFile(join(arc, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Personal' }, 'Profile 2': { name: '__ARC_SYSTEM_PROFILE' } } } }));
    await writeFile(join(arc, 'Profile 2', 'Login Data'), 'not used');

    const key = chromiumKey('keychain secret');
    const seal = (text: string) => {
      const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, 0x20));
      return Buffer.concat([Buffer.from('v10'), cipher.update(text, 'utf8'), cipher.final()]);
    };
    assert.equal(decryptChromiumValue(seal('héllo'), key), 'héllo');
    assert.equal(decryptChromiumValue(seal('x'), chromiumKey('another secret')), undefined);

    const file = join(arc, 'Default', 'Login Data');
    const db = new DatabaseSync(file);
    db.exec(`CREATE TABLE logins (origin_url TEXT, signon_realm TEXT, username_value TEXT, password_value BLOB, date_created INTEGER,
      date_password_modified INTEGER, blacklisted_by_user INTEGER)`);
    const insert = db.prepare('INSERT INTO logins VALUES (?, ?, ?, ?, ?, ?, ?)');
    // 2024-01-01T00:00:00Z in Chromium's microseconds since 1601.
    const created = (1_704_067_200_000 + 11_644_473_600_000) * 1000;
    insert.run('https://github.com/login', 'https://github.com/', 'ada', seal('gh-pass'), created, created + 1_000_000, 0);
    insert.run('android://hash@com.app/', 'android://hash@com.app/', 'ada', seal('app'), created, created, 0);
    insert.run('https://never.example/', 'https://never.example/', '', Buffer.alloc(0), created, created, 1);
    db.close();

    const profiles = await findChromiumProfiles(appData);
    assert.deepEqual(profiles.map((profile) => [profile.id, profile.name, profile.browser.name]), [['arc:Default', 'Personal', 'Arc']]);
    const { logins, skipped } = await readChromiumLogins(profiles[0].files[0], key);
    assert.deepEqual(logins, [{ origin: 'https://github.com', username: 'ada', password: 'gh-pass', createdAt: 1_704_067_200_000, updatedAt: 1_704_067_201_000 }]);
    assert.equal(skipped, 1, 'the app password is skipped; sites set to never save are not read');
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test('passkeys from Bitwarden, KeePassXC and Credential Exchange files can sign in', () => {
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ed = generateKeyPairSync('ed25519');
  const uuid = randomUUID();
  const bitwarden = readCredentialFile(JSON.stringify({
    encrypted: false,
    items: [
      { type: 2, name: 'A note' },
      { type: 1, name: 'GitHub', creationDate: '2024-05-01T00:00:00.000Z', login: {
        username: 'octocat', password: 'pw', uris: [{ uri: 'https://github.com/login' }],
        fido2Credentials: [{
          credentialId: uuid, keyType: 'public-key', keyAlgorithm: 'ECDSA', keyCurve: 'P-256',
          keyValue: ec.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url'), rpId: 'github.com',
          userHandle: Buffer.from('user-handle').toString('base64url'), userName: 'octocat', counter: '7', rpName: 'GitHub', discoverable: 'true'
        }]
      } }
    ]
  }));
  assert.equal(bitwarden.format, 'Bitwarden');
  assert.equal(bitwarden.logins[0].origin, 'https://github.com');
  assert.equal(bitwarden.skipped, 1);
  const [imported] = bitwarden.passkeys;
  assert.equal(imported.credentialId.toString('hex'), uuid.replace(/-/g, ''));
  assert.equal(imported.userHandle.toString(), 'user-handle');
  assert.equal(imported.signCount, 7);
  assert.equal(imported.algorithm, ES256);
  const { signCount } = getAssertion({ origin: 'https://github.com', rpId: 'github.com', challenge: Buffer.from('challenge'), userVerified: true }, {
    credentialId: imported.credentialId, userHandle: imported.userHandle, algorithm: imported.algorithm, signCount: imported.signCount,
    privateKey: createPrivateKey({ key: imported.privateKey, format: 'der', type: 'pkcs8' }), backupEligible: true, backupState: true
  });
  assert.equal(signCount, 8);

  assert.throws(() => readCredentialFile(JSON.stringify({ encrypted: true, passwordProtected: true, items: [] })), /encrypted/);

  const keepass = readCredentialFile(JSON.stringify({
    credentialId: 'AQIDBA', privateKey: ed.privateKey.export({ type: 'pkcs8', format: 'pem' }), relyingParty: 'webauthn.io',
    url: 'https://webauthn.io', userHandle: 'dXNlcg', username: 'ada'
  }));
  assert.equal(keepass.passkeys[0].algorithm, EDDSA);
  assert.equal(keepass.passkeys[0].rpId, 'webauthn.io');

  const cxf = readCredentialFile(JSON.stringify({
    version: { major: 1, minor: 0 }, exporterRpId: 'manager.example', exporterDisplayName: 'Manager', timestamp: 1705228800,
    accounts: [{ id: 'a', username: '', email: 'ada@example.com', items: [{
      id: 'i', title: 'Example', creationAt: 1705228800, scope: { urls: ['https://example.com'] },
      credentials: [
        { type: 'basic-auth', username: { fieldType: 'string', value: 'ada' }, password: { fieldType: 'concealed-string', value: 'pw' } },
        { type: 'passkey', credentialId: 'BQYH', rpId: 'example.com', username: 'ada', userDisplayName: 'Ada', userHandle: 'dXNlcg',
          key: ec.privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64url') },
        { type: 'passkey', credentialId: 'CAkK', rpId: 'example.com', userHandle: 'dXNlcg', key: 'bm90IGEga2V5' }
      ]
    }] }]
  }));
  assert.equal(cxf.format, 'Manager');
  assert.deepEqual(cxf.logins.map(({ origin, username }) => [origin, username]), [['https://example.com', 'ada']]);
  assert.equal(cxf.passkeys.length, 1);
  assert.equal(cxf.passkeys[0].createdAt, 1705228800000);
  assert.equal(cxf.skipped, 1, 'a key that does not parse is skipped');

  assert.throws(() => readCredentialFile('{"something":"else"}'), /Bitwarden JSON/);
});
