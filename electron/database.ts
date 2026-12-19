import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { BrowserTab, DownloadEntry, Folder, HistoryEntry, Space } from './types';
import type { ImportedArcSpace } from './arc-importer';

import { isSpaceTheme, type SpaceTheme } from './space-theme';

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
        parent_id TEXT REFERENCES folders(id) ON DELETE SET NULL,
        pinned INTEGER NOT NULL DEFAULT 1,
        position INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS pending_space_cleanup (space_id TEXT PRIMARY KEY);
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

    const spaceColumns = this.db.prepare('PRAGMA table_info(spaces)').all() as Array<{ name: string }>;
    if (!spaceColumns.some((column) => column.name === 'theme')) this.db.exec('ALTER TABLE spaces ADD COLUMN theme TEXT');

    const tabColumns = this.db.prepare('PRAGMA table_info(tabs)').all() as Array<{ name: string }>;
    if (!tabColumns.some((column) => column.name === 'favorite')) this.db.exec('ALTER TABLE tabs ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0');
    if (!tabColumns.some((column) => column.name === 'folder_id')) this.db.exec('ALTER TABLE tabs ADD COLUMN folder_id TEXT');
    if (!tabColumns.some((column) => column.name === 'archived')) this.db.exec('ALTER TABLE tabs ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');

    const folderColumns = this.db.prepare('PRAGMA table_info(folders)').all() as Array<{ name: string }>;
    if (!folderColumns.some((column) => column.name === 'parent_id')) this.db.exec('ALTER TABLE folders ADD COLUMN parent_id TEXT');
    if (!folderColumns.some((column) => column.name === 'pinned')) this.db.exec('ALTER TABLE folders ADD COLUMN pinned INTEGER NOT NULL DEFAULT 1');

    const row = this.db.prepare('SELECT COUNT(*) AS count FROM spaces').get() as { count: number };
    if (row.count === 0) {
      const id = randomUUID();
      this.db.prepare('INSERT INTO spaces (id, name, color, position) VALUES (?, ?, ?, ?)').run(id, 'Personal', '#9b8afb', 0);
      this.setPreference('activeSpaceId', id);
    }
    this.db.prepare("UPDATE tabs SET title = 'New Tab' WHERE url LIKE 'data:text/html%'").run();
  }

  listSpaces(): Space[] {
    const rows = this.db.prepare('SELECT id, name, color, position, theme FROM spaces ORDER BY position').all();
    return rows.map(({ id, name, color, position, theme }) => ({
      id: String(id), name: String(name), color: String(color), position: Number(position),
      theme: typeof theme === 'string' ? JSON.parse(theme) : undefined
    }));
  }

  saveSpaceTheme(id: string, theme: SpaceTheme) {
    if (!isSpaceTheme(theme)) throw new Error('Invalid space theme');
    const result = this.db.prepare('UPDATE spaces SET color = ?, theme = ? WHERE id = ?').run(theme.color, JSON.stringify(theme), id);
    if (!result.changes) throw new Error('Space no longer exists');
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
    const rows = this.db.prepare('SELECT id, space_id, name, parent_id, pinned, position, created_at FROM folders ORDER BY position').all() as Array<Record<string, string | number | null>>;
    return rows.map((row) => ({
      id: String(row.id), spaceId: String(row.space_id), name: String(row.name),
      parentId: row.parent_id ? String(row.parent_id) : undefined, pinned: Boolean(row.pinned),
      position: Number(row.position), createdAt: Number(row.created_at)
    }));
  }

  createSpace(name: string, color: string): Space {
    const id = randomUUID();
    const { position } = this.db.prepare('SELECT COALESCE(MAX(position), -1) + 1 AS position FROM spaces').get() as { position: number };
    this.db.prepare('INSERT INTO spaces (id, name, color, position) VALUES (?, ?, ?, ?)').run(id, name, color, position);
    return { id, name, color, position };
  }

  deleteSpace(id: string, newTabURL: string) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const spaces = this.listSpaces();
      const index = spaces.findIndex((space) => space.id === id);
      if (index < 0) throw new Error('Space no longer exists');
      this.db.prepare('DELETE FROM spaces WHERE id = ?').run(id);
      this.db.prepare('INSERT INTO pending_space_cleanup (space_id) VALUES (?)').run(id);
      let nextTabId: string | undefined;
      if (this.getPreference('activeSpaceId') === id || spaces.length === 1) {
        const next = spaces[index + 1] ?? spaces[index - 1] ?? this.createSpace('Personal', '#9b8afb');
        const recent = this.db.prepare('SELECT id FROM tabs WHERE space_id = ? AND archived = 0 ORDER BY last_active_at DESC LIMIT 1')
          .get(next.id) as { id: string } | undefined;
        nextTabId = recent?.id ?? this.createTab(next.id, newTabURL).id;
        this.setPreference('activeSpaceId', next.id);
        this.setPreference('activeTabId', nextTabId);
        this.setPreference('splitTabId', '');
      }
      this.db.exec('COMMIT');
      return nextTabId;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  pendingSpaceCleanup() {
    return this.db.prepare('SELECT space_id FROM pending_space_cleanup').all().map((row) => String(row.space_id));
  }

  finishSpaceCleanup(id: string) {
    this.db.prepare('DELETE FROM pending_space_cleanup WHERE space_id = ?').run(id);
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

  createFolder(spaceId: string, name: string, parentId?: string): Folder {
    const id = randomUUID();
    const createdAt = Date.now();
    const parent = parentId ? this.listFolders().find((folder) => folder.id === parentId && folder.spaceId === spaceId) : undefined;
    const resolvedParentId = parent?.id;
    const pinned = parent?.pinned ?? true;
    const siblingPositions = [
      ...this.listFolders().filter((folder) => folder.spaceId === spaceId && folder.parentId === resolvedParentId && (resolvedParentId !== undefined || folder.pinned === pinned)).map((folder) => folder.position),
      ...this.listTabs().filter((tab) => tab.spaceId === spaceId && tab.folderId === resolvedParentId && !tab.favorite && (resolvedParentId !== undefined || tab.pinned === pinned)).map((tab) => tab.position)
    ];
    const position = siblingPositions.length > 0 ? Math.max(...siblingPositions) + 1 : 0;
    this.db.prepare('INSERT INTO folders (id, space_id, name, parent_id, pinned, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, spaceId, name, resolvedParentId ?? null, Number(pinned), position, createdAt);
    return { id, spaceId, name, parentId: resolvedParentId, pinned, position, createdAt };
  }

  renameFolder(id: string, name: string) {
    this.db.prepare('UPDATE folders SET name = ? WHERE id = ?').run(name, id);
  }

  deleteFolder(id: string) {
    const folder = this.listFolders().find((candidate) => candidate.id === id);
    if (!folder) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('UPDATE tabs SET folder_id = ?, pinned = ? WHERE folder_id = ?').run(folder.parentId ?? null, Number(folder.pinned), id);
      this.db.prepare('UPDATE folders SET parent_id = ?, pinned = ? WHERE parent_id = ?').run(folder.parentId ?? null, Number(folder.pinned), id);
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
    const targetFolder = folderId ? this.listFolders().find((folder) => folder.id === folderId && folder.spaceId === tab.spaceId) : undefined;
    if (folderId && !targetFolder) return;
    const targetParentId = targetFolder?.id;
    const targetPinned = targetFolder?.pinned ?? tab.pinned;
    const siblingPositions = [
      ...this.listTabs().filter((candidate) => candidate.spaceId === tab.spaceId && candidate.folderId === targetParentId && !candidate.favorite && (targetParentId !== undefined || candidate.pinned === targetPinned)).map((candidate) => candidate.position),
      ...this.listFolders().filter((folder) => folder.spaceId === tab.spaceId && folder.parentId === targetParentId && (targetParentId !== undefined || folder.pinned === targetPinned)).map((folder) => folder.position)
    ];
    let position = siblingPositions.length > 0 ? Math.max(...siblingPositions) + 1 : 0;
    if (beforeTabId) {
      const before = this.listTabs().find((candidate) => candidate.id === beforeTabId && candidate.spaceId === tab.spaceId && candidate.folderId === targetParentId);
      if (before) {
        position = before.position;
        this.db.prepare('UPDATE tabs SET position = position + 1 WHERE space_id = ? AND COALESCE(folder_id, \'\') = COALESCE(?, \'\') AND favorite = 0 AND (? IS NOT NULL OR pinned = ?) AND position >= ? AND id != ?').run(tab.spaceId, targetParentId ?? null, targetParentId ?? null, Number(targetPinned), position, id);
        this.db.prepare('UPDATE folders SET position = position + 1 WHERE space_id = ? AND COALESCE(parent_id, \'\') = COALESCE(?, \'\') AND (? IS NOT NULL OR pinned = ?) AND position >= ?').run(tab.spaceId, targetParentId ?? null, targetParentId ?? null, Number(targetPinned), position);
      }
    }
    this.db.prepare('UPDATE tabs SET folder_id = ?, pinned = ?, position = ? WHERE id = ?').run(targetParentId ?? null, Number(targetPinned), position, id);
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
    let folderCount = 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      for (const importedSpace of spaces) {
        const space = this.createSpace(importedSpace.name, importedSpace.color ?? colors[this.listSpaces().length % colors.length]);
        const folderIDs = new Map<string, string>();
        for (const importedFolder of importedSpace.folders) {
          const id = randomUUID();
          const parentId = importedFolder.parentSourceId ? folderIDs.get(importedFolder.parentSourceId) : undefined;
          this.db.prepare('INSERT INTO folders (id, space_id, name, parent_id, pinned, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
            .run(id, space.id, importedFolder.name, parentId ?? null, Number(importedFolder.pinned), importedFolder.position, Date.now());
          folderIDs.set(importedFolder.sourceId, id);
          folderCount += 1;
        }
        for (const importedTab of importedSpace.tabs) {
          const id = randomUUID();
          const createdAt = Date.now();
          this.db.prepare(`INSERT INTO tabs
            (id, space_id, title, url, pinned, favorite, folder_id, position, created_at, last_active_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(id, space.id, importedTab.title, importedTab.url, Number(importedTab.pinned), Number(importedTab.favorite), importedTab.folderSourceId ? folderIDs.get(importedTab.folderSourceId) ?? null : null, importedTab.position, createdAt, importedTab.lastActiveAt);
          tabCount += 1;
        }
      }
      this.db.exec('COMMIT');
      return { spaces: spaces.length, folders: folderCount, tabs: tabCount };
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
