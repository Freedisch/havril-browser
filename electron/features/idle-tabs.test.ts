import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { WebContentsView } from 'electron';
import { BrowserDatabase } from '../db/database';
import { CLOSE_AFTER, IdleTabs, UNLOAD_AFTER } from './idle-tabs';

const MINUTE = 60_000;

function setup(t: TestContext) {
  const db = new BrowserDatabase(':memory:');
  t.after(() => db.close());
  const [space] = db.listSpaces();
  const audible = new Set<string>();
  const inspected = new Set<string>();
  const calls = new Set<unknown>();
  const objecting = new Set<string>();
  const views = new Map<string, WebContentsView>();
  const unloads: string[] = [];
  const miniPlayer = { tabId: undefined as string | undefined };
  const tabs = {
    activeTabId: undefined as string | undefined,
    splitTabId: undefined as string | undefined,
    view: (id: string) => views.get(id),
    unload(id: string, kept: () => void) {
      unloads.push(id);
      if (objecting.has(id)) kept();
      else views.delete(id);
    },
    archive: (id: string) => db.archiveTab(id)
  };
  const idle = new IdleTabs(db, tabs, miniPlayer, { mayBeInCall: (page) => calls.has(page) });
  /** A tab last used at time zero of the test's clock. */
  const tab = (loaded = true) => {
    const { id } = db.createTab(space.id, 'https://example.org');
    if (loaded) views.set(id, { webContents: {
      isCurrentlyAudible: () => audible.has(id), isDevToolsOpened: () => inspected.has(id)
    } } as WebContentsView);
    return id;
  };
  tabs.activeTabId = tab();
  const start = Date.now();
  return {
    db, space, tabs, miniPlayer, audible, inspected, calls, objecting, views, unloads, tab,
    after: (time: number) => idle.sweep(start + time),
    loaded: (id: string) => views.has(id),
    open: (id: string) => db.listTabs().some((candidate) => candidate.id === id)
  };
}

test('a background page unloads after an hour and its tab closes into the archive after twelve', (t) => {
  const { db, tab, after, loaded, open } = setup(t);
  const id = tab();
  after(UNLOAD_AFTER - MINUTE);
  assert.equal(loaded(id), true);
  after(UNLOAD_AFTER + MINUTE);
  assert.deepEqual([loaded(id), open(id)], [false, true]);
  after(CLOSE_AFTER - MINUTE);
  assert.equal(open(id), true);
  after(CLOSE_AFTER + MINUTE);
  assert.equal(open(id), false);
  assert.deepEqual(db.listArchivedTabs().map((archived) => archived.id), [id]);
});

test('the tabs on screen stay, and nothing happens while no window is open', (t) => {
  const { tabs, tab, after, loaded, open } = setup(t);
  const active = tabs.activeTabId!;
  const split = tabs.splitTabId = tab();
  after(CLOSE_AFTER * 2);
  assert.deepEqual([loaded(active), loaded(split)], [true, true]);
  tabs.activeTabId = tabs.splitTabId = undefined;
  const closed = tab(false);
  after(CLOSE_AFTER * 2);
  assert.deepEqual([loaded(active), loaded(split), open(closed)], [true, true, true]);
});

test('pinned tabs, favorites and tabs in folders unload but never close', (t) => {
  const { db, space, tab, after, loaded, open } = setup(t);
  const [pinned, favorite, filed] = [tab(), tab(), tab()];
  db.updateTab(pinned, { pinned: true });
  db.updateTab(favorite, { favorite: true });
  db.moveTab(filed, db.createFolder(space.id, 'Research').id);
  after(CLOSE_AFTER * 2);
  after(CLOSE_AFTER * 2 + MINUTE);
  for (const id of [pinned, favorite, filed]) assert.deepEqual([loaded(id), open(id)], [false, true]);
});

test('sound, the mini-player, calls and DevTools keep a page, which then gets a full hour', (t) => {
  const { tab, views, audible, inspected, calls, miniPlayer, after, loaded, open } = setup(t);
  const [music, video, call, debugging] = [tab(), tab(), tab(), tab()];
  audible.add(music);
  inspected.add(debugging);
  miniPlayer.tabId = video;
  calls.add(views.get(call)!.webContents);
  const end = CLOSE_AFTER * 2;
  after(end);
  for (const id of [music, video, call, debugging]) assert.equal(loaded(id), true);
  audible.clear();
  inspected.clear();
  calls.clear();
  miniPlayer.tabId = undefined;
  after(end + UNLOAD_AFTER - MINUTE);
  for (const id of [music, video, call, debugging]) assert.deepEqual([loaded(id), open(id)], [true, true]);
  after(end + UNLOAD_AFTER);
  for (const id of [music, video, call, debugging]) assert.equal(loaded(id), false);
});

test('a page with unsaved work stays open and is asked again only an hour later', (t) => {
  const { tab, objecting, unloads, after, loaded, open } = setup(t);
  const id = tab();
  objecting.add(id);
  const end = CLOSE_AFTER * 2;
  after(end);
  after(end + MINUTE);
  assert.deepEqual([unloads.length, loaded(id), open(id)], [1, true, true]);
  after(end + UNLOAD_AFTER);
  assert.equal(unloads.length, 2);
});

test('tabs imported from Arc count from their import, not from their last use in Arc', (t) => {
  const { db, after } = setup(t);
  db.importArcSpaces([{ name: 'Imported', folders: [], tabs: [
    { title: 'Old', url: 'https://example.org', pinned: false, favorite: false, position: 0, lastActiveAt: 12345 }
  ] }]);
  const imported = () => db.listTabs().some((candidate) => candidate.title === 'Old');
  after(CLOSE_AFTER - MINUTE);
  assert.equal(imported(), true);
  after(CLOSE_AFTER + MINUTE);
  assert.equal(imported(), false);
});
