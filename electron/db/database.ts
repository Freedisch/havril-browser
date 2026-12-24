import { eq, like } from 'drizzle-orm';
import type { SpaceTheme } from '../../shared/space-theme';
import type { DownloadEntry } from '../../shared/types';
import { openDatabase } from './connection';
import type { ImportedArcSpace } from './imported-space';
import { listDownloads, upsertDownload } from './repositories/downloads';
import { createFolder, deleteFolder, listFolders } from './repositories/folders';
import { listHistory, recordHistory, updateLatestHistoryTitle } from './repositories/history';
import { getPreference, setPreference } from './repositories/preferences';
import { createPersonalSpace, createSpace, deleteSpace, importArcSpaces, listSpaces, saveSpaceTheme } from './repositories/spaces';
import { createTab, listTabs, moveTab, updateTab, type TabUpdates } from './repositories/tabs';
import { folders } from './schema/browser/folders';
import { pendingSpaceCleanup, spaces } from './schema/browser/spaces';
import { tabs } from './schema/browser/tabs';

/** Synchronous storage API used by the browser. The vault has a separate connection and migrations. */
export class BrowserDatabase {
  private readonly db;

  /** `filePath` can be `:memory:` for a throwaway database. */
  constructor(filePath: string) {
    this.db = openDatabase(filePath, 'browser');
    this.db.transaction((tx) => {
      if (!tx.select({ id: spaces.id }).from(spaces).limit(1).get()) {
        setPreference(tx, 'activeSpaceId', createPersonalSpace(tx).id);
      }
      tx.update(tabs).set({ title: 'New Tab' }).where(like(tabs.url, 'data:text/html%')).run();
    }, { behavior: 'immediate' });
  }

  close() { this.db.$client.close(); }

  listSpaces() { return listSpaces(this.db); }
  createSpace(name: string, color: string) { return createSpace(this.db, name, color); }
  saveSpaceTheme(id: string, theme: SpaceTheme) { saveSpaceTheme(this.db, id, theme); }
  deleteSpace(id: string, newTabURL: string) { return deleteSpace(this.db, id, newTabURL); }
  importArcSpaces(spaces: ImportedArcSpace[]) { return importArcSpaces(this.db, spaces); }

  pendingSpaceCleanup() {
    return this.db.select().from(pendingSpaceCleanup).all().map((row) => row.spaceId);
  }

  finishSpaceCleanup(id: string) {
    this.db.delete(pendingSpaceCleanup).where(eq(pendingSpaceCleanup.spaceId, id)).run();
  }

  listTabs() { return listTabs(this.db, false); }
  listArchivedTabs() { return listTabs(this.db, true); }
  createTab(spaceId: string, url: string, id?: string) { return createTab(this.db, spaceId, url, id); }
  updateTab(id: string, updates: TabUpdates) { updateTab(this.db, id, updates); }
  moveTab(id: string, folderId: string | null, beforeTabId?: string) { moveTab(this.db, id, folderId, beforeTabId); }

  archiveTab(id: string) {
    this.db.update(tabs).set({ archived: true, favorite: false, pinned: false, folderId: null, lastActiveAt: Date.now() })
      .where(eq(tabs.id, id)).run();
  }

  restoreTab(id: string) {
    this.db.update(tabs).set({ archived: false, lastActiveAt: Date.now() }).where(eq(tabs.id, id)).run();
  }

  closeTab(id: string) { this.db.delete(tabs).where(eq(tabs.id, id)).run(); }

  listFolders() { return listFolders(this.db); }
  createFolder(spaceId: string, name: string, parentId?: string) { return createFolder(this.db, spaceId, name, parentId); }
  renameFolder(id: string, name: string) { this.db.update(folders).set({ name }).where(eq(folders.id, id)).run(); }
  deleteFolder(id: string) { deleteFolder(this.db, id); }

  recordHistory(tabId: string, url: string, title: string) { recordHistory(this.db, tabId, url, title); }
  updateLatestHistoryTitle(tabId: string, url: string, title: string) { updateLatestHistoryTitle(this.db, tabId, url, title); }
  listHistory(limit = 100) { return listHistory(this.db, limit); }
  upsertDownload(download: DownloadEntry) { upsertDownload(this.db, download); }
  listDownloads(limit = 50) { return listDownloads(this.db, limit); }

  getPreference(key: string) { return getPreference(this.db, key); }
  setPreference(key: string, value: string) { setPreference(this.db, key, value); }
}
