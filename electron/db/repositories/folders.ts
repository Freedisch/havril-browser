import { randomUUID } from 'node:crypto';
import { and, eq, isNull, max } from 'drizzle-orm';
import type { NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';
import type { Folder } from '../../../shared/types';
import { folders } from '../schema/browser/folders';
import { tabs } from '../schema/browser/tabs';

export function listFolders(db: NodeSQLiteDatabase): Folder[] {
  return db.select().from(folders).orderBy(folders.position).all()
    .map((row) => ({ ...row, parentId: row.parentId || undefined }));
}

export function findFolder(db: NodeSQLiteDatabase, spaceId: string, id: string) {
  return db.select().from(folders).where(and(eq(folders.id, id), eq(folders.spaceId, spaceId))).get();
}

// Tabs and folders share positions. Only the root has separate pinned and unpinned lists.
export function siblings(spaceId: string, parentId: string | undefined, pinned: boolean) {
  return {
    folders: and(eq(folders.spaceId, spaceId),
      parentId ? eq(folders.parentId, parentId) : and(isNull(folders.parentId), eq(folders.pinned, pinned))),
    tabs: and(eq(tabs.spaceId, spaceId), eq(tabs.favorite, false),
      parentId ? eq(tabs.folderId, parentId) : and(isNull(tabs.folderId), eq(tabs.pinned, pinned)))
  };
}

export function nextPosition(db: NodeSQLiteDatabase, group: ReturnType<typeof siblings>) {
  const folder = db.select({ last: max(folders.position) }).from(folders).where(group.folders).get();
  // Archived tabs shift with their siblings on insertion, but don't occupy a visible slot.
  const tab = db.select({ last: max(tabs.position) }).from(tabs).where(and(group.tabs, eq(tabs.archived, false))).get();
  return Math.max(folder?.last ?? -1, tab?.last ?? -1) + 1;
}

export function createFolder(db: NodeSQLiteDatabase, spaceId: string, name: string, parentId?: string): Folder {
  const parent = parentId ? findFolder(db, spaceId, parentId) : undefined;
  const pinned = parent?.pinned ?? true;
  const position = nextPosition(db, siblings(spaceId, parent?.id, pinned));
  const folder = { id: randomUUID(), spaceId, name, parentId: parent?.id, pinned, position, createdAt: Date.now() };
  db.insert(folders).values(folder).run();
  return folder;
}

export function deleteFolder(db: NodeSQLiteDatabase, id: string) {
  db.transaction((tx) => {
    const folder = tx.select().from(folders).where(eq(folders.id, id)).get();
    if (!folder) return;
    const { parentId, pinned } = folder;
    tx.update(tabs).set({ folderId: parentId, pinned }).where(eq(tabs.folderId, id)).run();
    tx.update(folders).set({ parentId, pinned }).where(eq(folders.parentId, id)).run();
    tx.delete(folders).where(eq(folders.id, id)).run();
  }, { behavior: 'immediate' });
}
