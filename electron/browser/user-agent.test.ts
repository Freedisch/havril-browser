import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chromiumUserAgent } from './user-agent';

test('Havril and Electron patch updates keep the same browser identity', () => {
  const prefix = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)';
  const before = `${prefix} Havril/0.1.1 Chrome/156.0.8078.121 Electron/45.5.0 Safari/537.36`;
  const after = `${prefix} Havril/0.1.2 Chrome/156.0.8078.159 Electron/45.8.2 Safari/537.36`;
  const reduced = `${prefix} Chrome/156.0.0.0 Safari/537.36`;
  assert.equal(chromiumUserAgent(before), reduced);
  assert.equal(chromiumUserAgent(after), reduced);
  assert.equal(chromiumUserAgent(reduced), reduced);
});

test('the browser identity follows Chromium major upgrades and preserves the platform', () => {
  const prefix = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko)';
  const updated = `${prefix} Havril/0.2.0-beta Chrome/157.0.8123.42 Electron/46.0.0 Safari/537.36`;
  assert.equal(chromiumUserAgent(updated), `${prefix} Chrome/157.0.0.0 Safari/537.36`);
});
