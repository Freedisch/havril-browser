import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { nativeKeychain } from './native-keychain';

// Only asks for an item that can't exist, which macOS answers without a prompt. Never reads a real secret.
test('Havril\'s keychain module answers a lookup for a missing item with null', { skip: process.platform !== 'darwin' || !nativeKeychain() }, async () => {
  const keychain = nativeKeychain()!;
  assert.equal(await keychain.readPassword(`Havril test ${randomUUID()}`, null), null);
  assert.equal(await keychain.readPassword(`Havril test ${randomUUID()}`, 'nobody'), null);
  assert.throws(() => keychain.readPassword('' as string, null), TypeError);
  assert.throws(() => keychain.readPassword('Havril test', 42 as unknown as string), TypeError);
});
