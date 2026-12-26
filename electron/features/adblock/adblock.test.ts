import { FiltersEngine, Request } from '@ghostery/adblocker';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { Session, WebContents } from 'electron';
import { AdBlocker } from './adblock';
import { loadFilters } from './lists';

const watch = 'https://www.youtube.com/watch?v=fixture';
const ad = 'https://ads.example/banner.js';

function setup() {
  const values = new Map<string, string>();
  const db = { getPreference: (key: string) => values.get(key), setPreference: (key: string, value: string) => values.set(key, value) };
  const engine = FiltersEngine.parse('||ads.example^\n@@||ads.example/allowed.js\nexample.org##.promotion\n||tracker.example^$third-party');
  const create = () => new AdBlocker(db, engine, () => {});
  return { values, create };
}

function space(blocker: AdBlocker, partition: string) {
  let listener!: (details: Partial<Electron.OnBeforeRequestListenerDetails>, callback: (result: { cancel: boolean }) => void) => void;
  let loads = 0;
  let registrations = 0;
  const session = {
    registerPreloadScript() { registrations++; },
    webRequest: { onBeforeRequest(fn: typeof listener) { listener = fn; } }
  } as unknown as Session;
  blocker.attach(session, partition);
  blocker.attach(session, partition);
  assert.equal(registrations, 1);
  const page = Object.assign(new EventEmitter(), {
    getURL: () => watch, session, isDestroyed: () => false, reload: () => { loads++; }
  }) as unknown as WebContents;
  blocker.watch(page);
  function blocked(url: string, details: Partial<Electron.OnBeforeRequestListenerDetails> = {}) {
    const results: boolean[] = [];
    listener({ url, resourceType: 'script', webContents: page, ...details }, result => results.push(result.cancel));
    assert.equal(results.length, 1);
    return results[0];
  }
  return { page, blocked, loads: () => loads };
}

test('Space requests honor exceptions, initiators and main frames, and count only blocked subresources', () => {
  const blocker = setup().create();
  const { page, blocked } = space(blocker, 'work');
  assert.equal(blocked(ad, { resourceType: 'mainFrame' }), false);
  assert.equal(blocked('https://ads.example/allowed.js'), false);
  assert.equal(blocked('data:text/plain,https://ads.example'), false);
  assert.equal(blocked(ad), true);
  assert.equal(blocked('https://tracker.example/a', { initiatorOrigin: 'https://tracker.example' }), false);
  assert.equal(blocked('https://tracker.example/a', { initiatorOrigin: 'https://other.example' }), true);
  assert.equal(blocked(ad, { webContents: undefined, referrer: watch }), true);
  assert.equal(blocker.status(page).blocked, 2);
  page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true });
  assert.equal(blocker.status(page).blocked, 2);
  page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false });
  assert.equal(blocker.status(page).blocked, 0);
});

test('the shield reloads only the intended site, saves per Space, and covers nested frames', () => {
  const { create } = setup();
  const blocker = create();
  const work = space(blocker, 'work');
  const home = space(blocker, 'home');
  assert.equal(blocker.toggleSite(work.page, 'stale.example'), undefined);
  assert.equal(work.loads(), 0);
  assert.equal(blocker.toggleSite(work.page, 'www.youtube.com'), false);
  assert.equal(work.loads(), 1);
  assert.equal(work.blocked(ad, { initiatorOrigin: 'https://iframe.example' }), false);
  assert.equal(blocker.styles(work.page, 'https://example.org/'), undefined);
  assert.equal(home.blocked(ad), true);
  assert.match(blocker.styles(home.page, 'https://example.org/')!, /\.promotion/);
  const fresh = create();
  const restored = space(fresh, 'work');
  assert.equal(restored.blocked(ad), false);
  fresh.forget(restored.page.session);
  assert.equal(space(create(), 'work').blocked(ad), true);
});

test('the global setting survives restart without erasing site preferences', () => {
  const { create } = setup();
  const blocker = create();
  blocker.toggleSite(space(blocker, 'work').page, 'www.youtube.com');
  blocker.setEnabled(false);
  const restored = create();
  const home = space(restored, 'home');
  assert.equal(restored.enabledFor(home.page), false);
  assert.equal(home.blocked(ad), false);
  restored.setEnabled(true);
  assert.equal(home.blocked(ad), true);
  assert.equal(space(restored, 'work').blocked(ad), false);
});

test('bundled filters block ads and trackers offline and survive a damaged cache without blocking video', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'havril-filter-test-'));
  try {
    const file = join(profile, 'adblock.bin');
    await writeFile(file, 'damaged');
    const engine = await loadFilters(profile);
    const matches = (url: string, type: 'script' | 'media' | 'xhr') =>
      engine.match(Request.fromRawDetails({ url, type, sourceUrl: watch })).match;
    assert.equal(matches('https://www.youtube.com/youtubei/v1/player/ad_break', 'xhr'), true);
    assert.equal(matches('https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js', 'script'), true);
    assert.equal(matches('https://www.google-analytics.com/analytics.js', 'script'), true);
    assert.equal(matches('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', 'xhr'), false);
    assert.equal(matches('https://rr1.googlevideo.com/videoplayback?itag=140', 'media'), false);
    assert.ok((await readFile(file)).length > 500_000);
    const cached = await loadFilters(profile);
    const cosmetics = cached.getCosmeticsFilters({ url: watch, hostname: 'www.youtube.com', domain: 'youtube.com', getInjectionRules: false });
    assert.match(cosmetics.styles, /ytd-ad-slot-renderer/);
    assert.deepEqual(cosmetics.scripts, []);
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
});
