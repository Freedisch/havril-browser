// Launch two versions of Havril with the same throwaway profile and restore a signed-in tab.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import electron from 'electron';
import { BrowserDatabase } from '../dist-electron/electron/db/database.js';

const visits = [];
const server = createServer((request, response) => {
  if (request.url !== '/account') return response.writeHead(404).end();
  visits.push({ agent: request.headers['user-agent'], cookies: request.headers.cookie?.split('; ').sort() });
  if (visits.length === 1) response.setHeader('Set-Cookie', [
    'login=fixture; Max-Age=3600; Secure; HttpOnly; SameSite=Lax; Path=/',
    '__Host-confirm=fixture; Max-Age=3600; Secure; HttpOnly; SameSite=Strict; Path=/',
    'temporary=fixture; HttpOnly; Path=/'
  ]);
  response.writeHead(200, { 'Cache-Control': 'no-store', 'Content-Type': 'text/html' });
  response.end('<!doctype html><title>Account</title>');
});

const folder = mkdtempSync(join(tmpdir(), 'havril-session-'));
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}/account`;
  const profile = join(folder, 'profile');
  mkdirSync(join(profile, 'data'), { recursive: true });
  const db = new BrowserDatabase(join(profile, 'data/northstar.sqlite'));
  db.createTab(db.listSpaces()[0].id, url);
  db.close();

  // Use the real startup and quit paths, including Chromium's normal cookie writes.
  symlinkSync(resolve(import.meta.dirname, '../assets'), join(folder, 'assets'), 'dir');
  writeFileSync(join(folder, 'main.cjs'), `
    const { app } = require('electron');
    app.setPath('userData', ${JSON.stringify(profile)});
    app.setPath('sessionData', ${JSON.stringify(profile)});
    app.on('web-contents-created', (_, page) => page.on('did-finish-load', () => {
      if (page.getURL() === ${JSON.stringify(url)}) setImmediate(() => app.quit());
    }));
    require(${JSON.stringify(resolve(import.meta.dirname, '../dist-electron/electron/main.js'))});
  `);
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NORTHSTAR_CAPTURE_PATH;
  delete env.VITE_DEV_SERVER_URL;
  for (const version of ['0.1.1', '0.1.2']) {
    writeFileSync(join(folder, 'package.json'), JSON.stringify({ name: 'Havril', version, main: 'main.cjs' }));
    await promisify(execFile)(electron, [`--user-data-dir=${profile}`, folder], { env, timeout: 20_000 });
  }
  assert.equal(visits.length, 2);
  assert.equal(visits[0].cookies, undefined);
  assert.deepEqual(visits[1].cookies, ['__Host-confirm=fixture', 'login=fixture']);
  assert.match(visits[0].agent, / Chrome\/\d+\.0\.0\.0 /);
  assert.doesNotMatch(visits[0].agent, / (Havril|Electron)\//);
  assert.equal(visits[1].agent, visits[0].agent);
  console.log('The restored tab kept its persistent cookies and browser identity across an update.');
} finally {
  server.close();
  rmSync(folder, { recursive: true, force: true });
}
