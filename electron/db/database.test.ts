import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { defaultTheme } from '../../shared/space-theme';
import { BrowserDatabase } from './database';
import type { ImportedArcSpace } from './imported-space';

function profile(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'havril-browser-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, 'northstar.sqlite');
}

function memory(t: TestContext) {
  const db = new BrowserDatabase(':memory:');
  t.after(() => db.close());
  return db;
}

test('older profiles keep their rows, gain missing columns and reopen without a second migration', (t) => {
  const file = profile(t);
  const old = new DatabaseSync(file);
  // A pre-Drizzle schema from before themes, nested folders, favorites and the archive.
  old.exec(`
    CREATE TABLE spaces (id TEXT PRIMARY KEY, name TEXT, color TEXT, position INTEGER);
    CREATE TABLE preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE tabs (id TEXT PRIMARY KEY, space_id TEXT REFERENCES spaces(id) ON DELETE CASCADE,
      title TEXT, url TEXT, favicon TEXT, pinned INTEGER, position INTEGER, created_at INTEGER, last_active_at INTEGER);
    CREATE TABLE folders (id TEXT PRIMARY KEY, space_id TEXT REFERENCES spaces(id) ON DELETE CASCADE,
      name TEXT, position INTEGER, created_at INTEGER);
    INSERT INTO spaces VALUES ('s', 'Work', '#112233', 0);
    INSERT INTO preferences VALUES ('activeSpaceId', 's');
    INSERT INTO tabs VALUES ('t', 's', 'Old', 'https://example.org/', NULL, 1, 0, 100, 200);
    INSERT INTO folders VALUES ('f', 's', 'Research', 1, 150);
  `);
  old.close();

  const db = new BrowserDatabase(file);
  assert.deepEqual(db.listSpaces(), [{ id: 's', name: 'Work', color: '#112233', position: 0, theme: undefined }]);
  assert.deepEqual(db.listTabs(), [{
    id: 't', spaceId: 's', title: 'Old', url: 'https://example.org/', favicon: undefined, folderId: undefined,
    pinned: true, favorite: false, archived: false, position: 0, createdAt: 100, lastActiveAt: 200
  }]);
  assert.equal(db.listFolders()[0].pinned, true);
  const theme = defaultTheme('#abcdef');
  db.saveSpaceTheme('s', theme);
  db.createFolder('s', 'Child', 'f');
  db.moveTab('t', 'f');
  db.updateTab('t', { title: "Ada's notes", favorite: true });
  db.setPreference('activeTabId', 't');
  db.close();

  const reopened = new BrowserDatabase(file);
  assert.deepEqual(reopened.listSpaces()[0].theme, theme);
  assert.equal(reopened.getPreference('activeTabId'), 't');
  assert.equal(reopened.listFolders().find((row) => row.name === 'Child')?.parentId, 'f');
  const [tab] = reopened.listTabs();
  assert.deepEqual([tab.folderId, tab.title, tab.favorite], ['f', "Ada's notes", true]);
  reopened.close();

  const check = new DatabaseSync(file, { readOnly: true });
  assert.equal(check.prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal');
  const names = check.prepare('SELECT name FROM __drizzle_migrations').all().map((row) => row.name);
  assert.ok(names.length > 0);
  assert.equal(new Set(names).size, names.length);
  assert.equal(check.prepare("SELECT name FROM sqlite_master WHERE name = 'logins'").get(), undefined);
  check.close();
});

test('moving tabs respects shared folder positions, pinned groups and space boundaries', (t) => {
  const db = memory(t);
  const [space] = db.listSpaces();
  const first = db.createTab(space.id, 'https://first.example');
  db.updateTab(first.id, { pinned: true, favicon: 'icon' });
  const folder = db.createFolder(space.id, 'Folder');
  const nested = db.createFolder(space.id, 'Nested', folder.id);
  const second = db.createTab(space.id, 'https://second.example');
  db.updateTab(second.id, { pinned: true });
  db.moveTab(second.id, null, first.id);
  assert.deepEqual(db.listTabs().map((tab) => [tab.id, tab.position]), [[second.id, 0], [first.id, 1]]);
  assert.equal(db.listFolders().find((row) => row.id === folder.id)?.position, 2);

  const other = db.createSpace('Other', '#333333');
  const foreign = db.createFolder(other.id, 'Elsewhere');
  db.moveTab(first.id, foreign.id);
  assert.equal(db.listTabs().find((tab) => tab.id === first.id)?.folderId, undefined);
  db.moveTab(first.id, nested.id);
  db.deleteFolder(nested.id);
  db.updateTab(first.id, { favorite: true, favicon: undefined });
  db.updateTab(first.id, {});
  const [favorite] = db.listTabs();
  assert.deepEqual([favorite.id, favorite.folderId, favorite.favicon], [first.id, folder.id, undefined]);
  db.archiveTab(first.id);
  const [archived] = db.listArchivedTabs();
  assert.deepEqual([archived.id, archived.pinned, archived.favorite, archived.folderId], [first.id, false, false, undefined]);
  db.restoreTab(first.id);
  assert.equal(db.listArchivedTabs().length, 0);
  assert.equal(db.listTabs().length, 2);
});

test('deleting spaces cascades, queues cleanup and restores an active tab, including for the last space', (t) => {
  const db = memory(t);
  const [first] = db.listSpaces();
  db.createFolder(first.id, 'To be deleted');
  db.archiveTab(db.createTab(first.id, 'about:blank').id);
  const next = db.createSpace('Next', '#111111');
  const tab = db.createTab(next.id, 'https://example.org');
  db.setPreference('splitTabId', tab.id);
  assert.equal(db.deleteSpace(first.id, 'about:blank'), tab.id);
  assert.deepEqual(db.listArchivedTabs(), []);
  assert.deepEqual(db.listFolders(), []);
  assert.deepEqual(db.pendingSpaceCleanup(), [first.id]);
  assert.equal(db.getPreference('activeSpaceId'), next.id);
  assert.equal(db.getPreference('splitTabId'), '');
  db.finishSpaceCleanup(first.id);
  assert.throws(() => db.deleteSpace(first.id, 'about:blank'), /no longer exists/);
  assert.deepEqual(db.pendingSpaceCleanup(), []);
  const replacement = db.deleteSpace(next.id, 'about:blank');
  assert.equal(db.listSpaces()[0].name, 'Personal');
  assert.equal(db.listTabs()[0].id, replacement);
  assert.equal(db.getPreference('activeTabId'), replacement);
});

test('Arc imports keep nested folders and roll back the entire batch on a failed insert', (t) => {
  const db = memory(t);
  const source: ImportedArcSpace = {
    name: 'Imported',
    folders: [
      { sourceId: 'a', name: 'Root', pinned: false, position: 0 },
      { sourceId: 'b', name: 'Child', parentSourceId: 'a', pinned: false, position: 0 }
    ],
    tabs: [{
      title: 'Article', url: 'https://example.org', pinned: false, favorite: false, folderSourceId: 'b',
      position: 0, lastActiveAt: 12345
    }]
  };
  const many = Array.from({ length: 205 }, (_, position) => ({ ...source.tabs[0], position }));
  const broken = { ...source, tabs: [...many, { ...source.tabs[0], lastActiveAt: NaN }] };
  assert.throws(() => db.importArcSpaces([source, broken]));
  assert.equal(db.listSpaces().length, 1);
  assert.deepEqual(db.listFolders(), []);
  assert.deepEqual(db.listTabs(), []);
  assert.deepEqual(db.importArcSpaces([{ ...source, tabs: many }]), { spaces: 1, folders: 2, tabs: 205 });
  const folders = db.listFolders();
  const root = folders.find((row) => row.name === 'Root')!;
  const child = folders.find((row) => row.name === 'Child')!;
  assert.equal(child.parentId, root.id);
  const imported = db.listTabs();
  assert.deepEqual(imported.map((tab) => tab.position), many.map((tab) => tab.position));
  const [tab] = imported;
  assert.deepEqual([tab.folderId, tab.pinned, tab.lastActiveAt], [child.id, false, 12345]);
});

test('history coalesces repeat visits, limits retention and updates only the latest matching title', (t) => {
  const file = profile(t);
  new BrowserDatabase(file).close();
  const seed = new DatabaseSync(file);
  seed.exec(`
    WITH RECURSIVE visits(n) AS (VALUES(1) UNION ALL SELECT n + 1 FROM visits WHERE n < 5000)
    INSERT INTO history (tab_id, url, title, visited_at) SELECT 'a', 'https://example.org', 'Old', n FROM visits;
  `);
  seed.close();
  const db = new BrowserDatabase(file);
  db.recordHistory('a', 'data:text/html,test', 'Internal');
  db.recordHistory('a', 'https://example.org', 'First');
  db.recordHistory('a', 'https://example.org', 'Repeat');
  assert.equal(db.listHistory(1)[0].title, 'Repeat');
  db.updateLatestHistoryTitle('a', 'https://example.org', 'Latest');
  const rows = db.listHistory(6000);
  assert.equal(rows.length, 5000);
  assert.deepEqual(rows.slice(0, 2).map((row) => [row.id, row.title]), [[5001, 'Latest'], [5000, 'Old']]);
  assert.equal(rows.at(-1)?.id, 2);
  db.close();
});

test('download updates preserve original metadata and clear optional paths', (t) => {
  const db = memory(t);
  const download = {
    id: 'd', url: 'https://example.org/file', filename: 'file', path: '/Downloads/file', state: 'progressing',
    totalBytes: 100, receivedBytes: 10, startedAt: 20, updatedAt: 30
  } as const;
  db.upsertDownload(download);
  db.upsertDownload({ ...download, filename: 'other', path: undefined, startedAt: 25, state: 'completed', receivedBytes: 100, updatedAt: 50 });
  assert.deepEqual(db.listDownloads(), [{ ...download, path: undefined, state: 'completed', receivedBytes: 100, updatedAt: 50 }]);
});
