import assert from 'node:assert/strict';
import { test } from 'node:test';
import { credentialSettings, DEFAULT_CREDENTIAL_SETTINGS, describeBrowserImport, displayOrigin, isValidRpId, loginMatch, siteOf, webOrigin } from './credentials';

test('a site is the registrable part of a host name', () => {
  assert.equal(siteOf('gist.github.com'), 'github.com');
  assert.equal(siteOf('www.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(siteOf('ada.github.io'), 'ada.github.io');
  assert.equal(siteOf('localhost'), 'localhost');
  assert.equal(siteOf('192.168.1.10'), '192.168.1.10');
});

test('passwords are offered to their own site, never over a weaker connection', () => {
  assert.equal(loginMatch('https://github.com', 'https://github.com'), 'exact');
  assert.equal(loginMatch('https://github.com', 'https://gist.github.com'), 'site');
  assert.equal(loginMatch('http://example.com', 'https://example.com'), 'site');
  assert.equal(loginMatch('https://example.com', 'http://example.com'), undefined);
  assert.equal(loginMatch('https://a.github.io', 'https://b.github.io'), undefined);
  assert.equal(loginMatch('https://example.com', 'https://example.com:8443'), undefined);
  assert.equal(loginMatch('https://github.com', 'https://github.com.evil.example'), undefined);
  assert.equal(loginMatch('https://10.0.0.1', 'https://10.0.0.2'), undefined);
});

test('passkeys belong to the page\'s host or a parent domain that is not a public suffix', () => {
  assert.ok(isValidRpId('example.com', 'https://login.example.com'));
  assert.ok(isValidRpId('login.example.com', 'https://login.example.com'));
  assert.ok(isValidRpId('localhost', 'http://localhost:3000'));
  assert.ok(!isValidRpId('co.uk', 'https://shop.co.uk'));
  assert.ok(!isValidRpId('github.io', 'https://ada.github.io'));
  assert.ok(!isValidRpId('other.com', 'https://example.com'));
  assert.ok(!isValidRpId('ample.com', 'https://example.com'));
  assert.ok(!isValidRpId('example.com', 'http://example.com'), 'WebAuthn needs a secure page');
});

test('addresses from exports become origins', () => {
  assert.equal(webOrigin('https://github.com/login?next=1'), 'https://github.com');
  assert.equal(webOrigin('accounts.example.com'), 'https://accounts.example.com');
  assert.equal(webOrigin('android://abc@com.app/'), undefined);
  assert.equal(webOrigin(''), undefined);
  assert.equal(displayOrigin('https://github.com'), 'github.com');
  assert.equal(displayOrigin('http://localhost:3000'), 'http://localhost:3000');
});

test('settings keep only known values of the right type', () => {
  assert.deepEqual(credentialSettings(undefined), DEFAULT_CREDENTIAL_SETTINGS);
  assert.deepEqual(credentialSettings('nonsense'), DEFAULT_CREDENTIAL_SETTINGS);
  const changed = credentialSettings({ autofill: false, autoImport: 'yes', importFrom: ['arc:Default', 'arc:Default', 7, '', 'chrome:Profile 1'], extra: true });
  assert.equal(changed.autofill, false);
  assert.equal(changed.autoImport, false);
  assert.deepEqual(changed.importFrom, ['arc:Default', 'chrome:Profile 1']);
  assert.ok(!('extra' in changed));
  // Changes lay over what is already set.
  assert.deepEqual(credentialSettings({ offerToSave: false }, changed), { ...changed, offerToSave: false });
  assert.equal(credentialSettings({ importFrom: Array.from({ length: 80 }, (_, index) => `arc:${index}`) }).importFrom.length, 50);
});

test('an import report reads as one line', () => {
  const at = Date.now();
  assert.equal(describeBrowserImport({ at, passwords: 3, browsers: ['Arc'], failures: [] }), 'Imported 3 passwords from Arc.');
  assert.equal(describeBrowserImport({ at, passwords: 1, browsers: ['Arc', 'Brave', 'Google Chrome'], failures: [] }), 'Imported 1 password from Arc, Brave and Google Chrome.');
  assert.equal(describeBrowserImport({ at, passwords: 0, browsers: ['Arc'], failures: [] }), 'Your passwords from Arc are up to date.');
  assert.equal(describeBrowserImport({ at, passwords: 0, browsers: [], failures: [{ browser: 'Arc', message: 'No.', denied: true }] }), 'No.');
  assert.equal(describeBrowserImport({ at, passwords: 2, browsers: ['Arc'], failures: [{ browser: 'Brave', message: 'Locked.', denied: false }] }), 'Imported 2 passwords from Arc. Locked.');
});
