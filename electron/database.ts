import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BrowserTab, DownloadEntry, Folder, HistoryEntry, Space } from './types';
import type { ImportedArcSpace } from './arc-importer';

export class BrowserDatabase {
  private db: DatabaseSync;

  constructor() {
    const dataDirectory = join(app.getPath('userData'), 'data');
    mkdirSync(dataDirectory, { recursive: true });
    this.db = new DatabaseSync(join(dataDirectory, 'northstar.sqlite'));
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    this.migrate();
  }

  private migrate() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS spaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        color TEXT NOT NULL,
        position INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tabs (
        id TEXT PRIMARY KEY,
        space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
        title TEXT NOT NULL,
        url TEXT NOT NULL,
        favicon TEXT,
        pinned INTEGER NOT NULL DEFAULT 0,
        favorite INTEGER NOT NULL DEFAULT 0,
        folder_id TEXT,
        position INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        last_active_at INTEGER NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS folders (
        id TEXT PRIMARY KEY,
        space_id TEXT NOT NULL REFERENCES spaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        position INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS preferences (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tab_id TEXT,
        url TEXT NOT NULL,
        title TEXT NOT NULL,
        visited_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS history_visited_at ON history(visited_at DESC);
      CREATE TABLE IF NOT EXISTS downloads (
        id TEXT PRIMARY KEY,
        url TEXT NOT NULL,
        filename TEXT NOT NULL,
        path TEXT,
        state TEXT NOT NULL,
        total_bytes INTEGER NOT NULL,
        received_bytes INTEGER NOT NULL,
        started_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `);

    const tabColumns = this.db.prepare('PRAGMA table_info(tabs)').all() as Array<{ name: string }>;
    if (!tabColumns.some((column) => column.name === 'favorite')) this.db.exec('ALTER TABLE tabs ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0');
    if (!tabColumns.some((column) => column.name === 'folder_id')) this.db.exec('ALTER TABLE tabs ADD COLUMN folder_id TEXT');
    if (!tabColumns.some((column) => column.name === 'archived')) this.db.exec('ALTER TABLE tabs ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');

    const row = this.db.prepare('SELECT COUNT(*) AS count FROM spaces').get() as { count: number };
    if (row.count === 0) {
      const id = randomUUID();
      this.db.prepare('INSERT INTO spaces (id, name, color, position) VALUES (?, ?, ?, ?)').run(id, 'Personal', '#9b8afb', 0);
      this.setPreference('activeSpaceId', id);
    }
    this.db.prepare("UPDATE tabs SET title = 'New Tab' WHERE url LIKE 'data:text/html%'").run();
  }

  listSpaces(): Space[] {
    return this.db.prepare('SELECT id, name, color, position FROM spaces ORDER BY position').all() as unknown as Space[];
  }

  listTabs(): BrowserTab[] {
    const rows = this.db.prepare(`
      SELECT id, space_id, title, url, favicon, pinned, favorite, folder_id, position, created_at, last_active_at, archived
      FROM tabs WHERE archived = 0 ORDER BY favorite DESC, pinned DESC, position, last_active_at DESC
    `).all() as Array<Record<string, string | number | null>>;
    return rows.map((row) => ({
      id: String(row.id), spaceId: String(row.space_id), title: String(row.title),
      url: String(row.url), favicon: row.favicon ? String(row.favicon) : undefined,
      pinned: Boolean(row.pinned), favorite: Boolean(row.favorite),
      folderId: row.folder_id ? String(row.folder_id) : undefined, position: Number(row.position),
      createdAt: Number(row.created_at), lastActiveAt: Number(row.last_active_at), archived: Boolean(row.archived)
    }));
  }

  listArchivedTabs(): BrowserTab[] {
    const rows = this.db.prepare(`
      SELECT id, space_id, title, url, favicon, pinned, favorite, folder_id, position, created_at, last_active_at, archived
      FROM tabs WHERE archived = 1 ORDER BY last_active_at DESC
    `).all() as Array<Record<string, string | number | null>>;
    return rows.map((row) => ({
      id: String(row.id), spaceId: String(row.space_id), title: String(row.title), url: String(row.url),
      favicon: row.favicon ? String(row.favicon) : undefined, pinned: Boolean(row.pinned), favorite: Boolean(row.favorite),
      folderId: row.folder_id ? String(row.folder_id) : undefined, position: Number(row.position),
      createdAt: Number(row.created_at), lastActiveAt: Number(row.last_active_at), archived: true
    }));
  }

  listFolders(): Folder[] {
    const rows = this.db.prepare('SELECT id, space_id, name, position, created_at FROM folders ORDER BY position').all() as Array<Record<string, string | number>>;
    return rows.map((row) => ({ id: String(row.id), spaceId: String(row.space_id), name: String(row.name), position: Number(row.position), createdAt: Number(row.created_at) }));
  }

  createSpace(name: string, color: string): Space {
    const id = randomUUID();
    const position = this.listSpaces().length;
    this.db.prepare('INSERT INTO spaces (id, name, color, position) VALUES (?, ?, ?, ?)').run(id, name, color, position);
    return { id, name, color, position };
  }

  createTab(spaceId: string, url: string): BrowserTab {
    const id = randomUUID();
    const now = Date.now();
    const position = this.listTabs().filter((tab) => tab.spaceId === spaceId).length;
    this.db.prepare(`INSERT INTO tabs
      (id, space_id, title, url, pinned, position, created_at, last_active_at)
      VALUES (?, ?, ?, ?, 0, ?, ?, ?)`
    ).run(id, spaceId, 'New Tab', url, position, now, now);
    return { id, spaceId, title: 'New Tab', url, pinned: false, favorite: false, position, createdAt: now, lastActiveAt: now, archived: false };
  }

  createFolder(spaceId: string, name: string): Folder {
    const id = randomUUID();
    const createdAt = Date.now();
    const position = this.listFolders().filter((folder) => folder.spaceId === spaceId).length;
    this.db.prepare('INSERT INTO folders (id, space_id, name, position, created_at) VALUES (?, ?, ?, ?, ?)').run(id, spaceId, name, position, createdAt);
    return { id, spaceId, name, position, createdAt };
  }

  renameFolder(id: string, name: string) {
    this.db.prepare('UPDATE folders SET name = ? WHERE id = ?').run(name, id);
  }

  deleteFolder(id: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE tabs SET folder_id = NULL WHERE folder_id = ?').run(id);
      this.db.prepare('DELETE FROM folders WHERE id = ?').run(id);
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  archiveTab(id: string) {
    this.db.prepare('UPDATE tabs SET archived = 1, favorite = 0, pinned = 0, folder_id = NULL, last_active_at = ? WHERE id = ?').run(Date.now(), id);
  }

  restoreTab(id: string) {
    this.db.prepare('UPDATE tabs SET archived = 0, last_active_at = ? WHERE id = ?').run(Date.now(), id);
  }

  moveTab(id: string, folderId: string | null, beforeTabId?: string) {
    const tab = this.listTabs().find((candidate) => candidate.id === id);
    if (!tab) return;
    if (folderId && !this.listFolders().some((folder) => folder.id === folderId && folder.spaceId === tab.spaceId)) return;
    let position = this.listTabs().filter((candidate) => candidate.spaceId === tab.spaceId && (candidate.folderId ?? null) === folderId).length;
    if (beforeTabId) {
      const before = this.listTabs().find((candidate) => candidate.id === beforeTabId && candidate.spaceId === tab.spaceId && (candidate.folderId ?? null) === folderId);
      if (before) {
        position = before.position;
        this.db.prepare('UPDATE tabs SET position = position + 1 WHERE space_id = ? AND COALESCE(folder_id, \'\') = COALESCE(?, \'\') AND position >= ? AND id != ?').run(tab.spaceId, folderId, position, id);
      }
    }
    this.db.prepare('UPDATE tabs SET folder_id = ?, position = ? WHERE id = ?').run(folderId, position, id);
  }

  recordHistory(tabId: string, url: string, title: string) {
    if (!url.startsWith('http://') && !url.startsWith('https://')) return;
    const now = Date.now();
    const latest = this.db.prepare('SELECT id, url, visited_at FROM history WHERE tab_id = ? ORDER BY visited_at DESC LIMIT 1').get(tabId) as { id: number; url: string; visited_at: number } | undefined;
    if (latest?.url === url && now - latest.visited_at < 10_000) {
      this.db.prepare('UPDATE history SET title = ?, visited_at = ? WHERE id = ?').run(title || url, now, latest.id);
    } else {
      this.db.prepare('INSERT INTO history (tab_id, url, title, visited_at) VALUES (?, ?, ?, ?)').run(tabId, url, title || url, now);
      this.db.prepare('DELETE FROM history WHERE id NOT IN (SELECT id FROM history ORDER BY visited_at DESC LIMIT 5000)').run();
    }
  }

  updateLatestHistoryTitle(tabId: string, url: string, title: string) {
    this.db.prepare('UPDATE history SET title = ? WHERE id = (SELECT id FROM history WHERE tab_id = ? AND url = ? ORDER BY visited_at DESC LIMIT 1)').run(title || url, tabId, url);
  }

  listHistory(limit = 100): HistoryEntry[] {
    const rows = this.db.prepare('SELECT id, tab_id, url, title, visited_at FROM history ORDER BY visited_at DESC LIMIT ?').all(limit) as Array<Record<string, string | number | null>>;
    return rows.map((row) => ({ id: Number(row.id), tabId: row.tab_id ? String(row.tab_id) : undefined, url: String(row.url), title: String(row.title), visitedAt: Number(row.visited_at) }));
  }

  upsertDownload(download: DownloadEntry) {
    this.db.prepare(`INSERT INTO downloads
      (id, url, filename, path, state, total_bytes, received_bytes, started_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET path = excluded.path, state = excluded.state,
        total_bytes = excluded.total_bytes, received_bytes = excluded.received_bytes, updated_at = excluded.updated_at`
    ).run(download.id, download.url, download.filename, download.path ?? null, download.state, download.totalBytes, download.receivedBytes, download.startedAt, download.updatedAt);
  }

  listDownloads(limit = 50): DownloadEntry[] {
    const rows = this.db.prepare(`SELECT id, url, filename, path, state, total_bytes, received_bytes, started_at, updated_at
      FROM downloads ORDER BY started_at DESC LIMIT ?`).all(limit) as Array<Record<string, string | number | null>>;
    return rows.map((row) => ({
      id: String(row.id), url: String(row.url), filename: String(row.filename), path: row.path ? String(row.path) : undefined,
      state: String(row.state) as DownloadEntry['state'], totalBytes: Number(row.total_bytes), receivedBytes: Number(row.received_bytes),
      startedAt: Number(row.started_at), updatedAt: Number(row.updated_at)
    }));
  }

  importArcSpaces(spaces: ImportedArcSpace[]) {
    const colors = ['#9b8afb', '#ef8d75', '#57bba7', '#e4b95e', '#70a6e8', '#cf78b5'];
    let tabCount = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const importedSpace of spaces) {
        const space = this.createSpace(importedSpace.name, colors[this.listSpaces().length % colors.length]);
        const folderIDs = new Map<string, string>();
        for (const folderName of new Set(importedSpace.tabs.map((tab) => tab.folderName).filter((name): name is string => Boolean(name)))) {
          folderIDs.set(folderName, this.createFolder(space.id, folderName).id);
        }
        for (const [position, importedTab] of importedSpace.tabs.entries()) {
          const id = randomUUID();
          const createdAt = Date.now();
          this.db.prepare(`INSERT INTO tabs
            (id, space_id, title, url, pinned, favorite, folder_id, position, created_at, last_active_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(id, space.id, importedTab.title, importedTab.url, Number(importedTab.pinned), Number(importedTab.favorite), importedTab.folderName ? folderIDs.get(importedTab.folderName) ?? null : null, position, createdAt, importedTab.lastActiveAt);
          tabCount += 1;
        }
      }
      this.db.exec('COMMIT');
      return { spaces: spaces.length, tabs: tabCount };
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  updateTab(id: string, updates: Partial<Pick<BrowserTab, 'title' | 'url' | 'favicon' | 'pinned' | 'favorite' | 'lastActiveAt'>>) {
    const allowed = { title: 'title', url: 'url', favicon: 'favicon', pinned: 'pinned', favorite: 'favorite', lastActiveAt: 'last_active_at' } as const;
    for (const [key, value] of Object.entries(updates)) {
      const column = allowed[key as keyof typeof allowed];
      if (column) this.db.prepare(`UPDATE tabs SET ${column} = ? WHERE id = ?`).run(typeof value === 'boolean' ? Number(value) : value ?? null, id);
    }
  }

  closeTab(id: string) { this.db.prepare('DELETE FROM tabs WHERE id = ?').run(id); }

  getPreference(key: string): string | undefined {
    const row = this.db.prepare('SELECT value FROM preferences WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value;
  }

  setPreference(key: string, value: string) {
    this.db.prepare('INSERT INTO preferences (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
  }
}
