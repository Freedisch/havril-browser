import { randomUUID } from 'node:crypto';
import { and, desc, eq, gte, isNull, ne, sql } from 'drizzle-orm';
import type { NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';
import type { BrowserTab } from '../../../shared/types';
import { folders } from '../schema/browser/folders';
import { tabs } from '../schema/browser/tabs';
import { findFolder, nextPosition, siblings } from './folders';

export function listTabs(db: NodeSQLiteDatabase, archived: boolean): BrowserTab[] {
  const order = archived ? [desc(tabs.lastActiveAt)] : [desc(tabs.favorite), desc(tabs.pinned), tabs.position, desc(tabs.lastActiveAt)];
  return db.select().from(tabs).where(eq(tabs.archived, archived)).orderBy(...order).all()
    .map((row) => ({ ...row, favicon: row.favicon || undefined, folderId: row.folderId || undefined }));
}

export function createTab(db: NodeSQLiteDatabase, spaceId: string, url: string, id: string = randomUUID()): BrowserTab {
  const position = db.$count(tabs, and(eq(tabs.spaceId, spaceId), eq(tabs.archived, false))).sync();
  const now = Date.now();
  const tab = {
    id, spaceId, title: 'New Tab', url, pinned: false, favorite: false,
    position, createdAt: now, lastActiveAt: now, archived: false
  };
  db.insert(tabs).values(tab).run();
  return tab;
}

export type TabUpdates = Partial<Pick<BrowserTab, 'title' | 'url' | 'favicon' | 'pinned' | 'favorite' | 'lastActiveAt'>>;

export function updateTab(db: NodeSQLiteDatabase, id: string, updates: TabUpdates) {
  const { title, url, pinned, favorite, lastActiveAt } = updates;
  // Drizzle skips undefined fields. An explicitly cleared favicon must write NULL.
  const favicon = Object.hasOwn(updates, 'favicon') ? updates.favicon ?? null : undefined;
  const changes = { title, url, favicon, pinned, favorite, lastActiveAt };
  if (Object.values(changes).some((value) => value !== undefined)) {
    db.update(tabs).set(changes).where(eq(tabs.id, id)).run();
  }
}

export function moveTab(db: NodeSQLiteDatabase, id: string, folderId: string | null, beforeTabId?: string) {
  db.transaction((tx) => {
    const tab = tx.select().from(tabs).where(and(eq(tabs.id, id), eq(tabs.archived, false))).get();
    if (!tab) return;
    const folder = folderId ? findFolder(tx, tab.spaceId, folderId) : undefined;
    if (folderId && !folder) return;
    const pinned = folder?.pinned ?? tab.pinned;
    const group = siblings(tab.spaceId, folder?.id, pinned);
    const before = beforeTabId ? tx.select({ position: tabs.position }).from(tabs).where(and(
      eq(tabs.id, beforeTabId), eq(tabs.spaceId, tab.spaceId), eq(tabs.archived, false),
      folder ? eq(tabs.folderId, folder.id) : isNull(tabs.folderId)
    )).get() : undefined;
    const position = before?.position ?? nextPosition(tx, group);
    if (before) {
      tx.update(tabs).set({ position: sql`${tabs.position} + 1` })
        .where(and(group.tabs, gte(tabs.position, position), ne(tabs.id, id))).run();
      tx.update(folders).set({ position: sql`${folders.position} + 1` })
        .where(and(group.folders, gte(folders.position, position))).run();
    }
    tx.update(tabs).set({ folderId: folder?.id ?? null, pinned, position }).where(eq(tabs.id, id)).run();
  }, { behavior: 'immediate' });
}
