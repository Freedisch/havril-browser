import { randomUUID } from 'node:crypto';
import { and, desc, eq, max } from 'drizzle-orm';
import type { NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';
import { isSpaceTheme, type SpaceTheme } from '../../../shared/space-theme';
import type { Space } from '../../../shared/types';
import type { ImportedArcSpace } from '../imported-space';
import { folders } from '../schema/browser/folders';
import { pendingSpaceCleanup, spaces } from '../schema/browser/spaces';
import { tabs } from '../schema/browser/tabs';
import { getPreference, setPreference } from './preferences';
import { createTab } from './tabs';

export function listSpaces(db: NodeSQLiteDatabase): Space[] {
  return db.select().from(spaces).orderBy(spaces.position).all()
    .map((row) => ({ ...row, theme: row.theme ?? undefined }));
}

export function saveSpaceTheme(db: NodeSQLiteDatabase, id: string, theme: SpaceTheme) {
  if (!isSpaceTheme(theme)) throw new Error('Invalid space theme');
  const result = db.update(spaces).set({ color: theme.color, theme }).where(eq(spaces.id, id)).run();
  if (!result.changes) throw new Error('Space no longer exists');
}

export function createSpace(db: NodeSQLiteDatabase, name: string, color: string): Space {
  const last = db.select({ position: max(spaces.position) }).from(spaces).get();
  const space = { id: randomUUID(), name, color, position: (last?.position ?? -1) + 1 };
  db.insert(spaces).values(space).run();
  return space;
}

export function createPersonalSpace(db: NodeSQLiteDatabase) {
  return createSpace(db, 'Personal', '#9b8afb');
}

export function deleteSpace(db: NodeSQLiteDatabase, id: string, newTabURL: string) {
  return db.transaction((tx) => {
    const all = listSpaces(tx);
    const index = all.findIndex((space) => space.id === id);
    if (index < 0) throw new Error('Space no longer exists');
    tx.delete(spaces).where(eq(spaces.id, id)).run();
    tx.insert(pendingSpaceCleanup).values({ spaceId: id }).run();
    if (getPreference(tx, 'activeSpaceId') !== id && all.length > 1) return undefined;

    const next = all[index + 1] ?? all[index - 1] ?? createPersonalSpace(tx);
    const recent = tx.select({ id: tabs.id }).from(tabs)
      .where(and(eq(tabs.spaceId, next.id), eq(tabs.archived, false)))
      .orderBy(desc(tabs.lastActiveAt)).limit(1).get();
    const nextTabId = recent?.id ?? createTab(tx, next.id, newTabURL).id;
    setPreference(tx, 'activeSpaceId', next.id);
    setPreference(tx, 'activeTabId', nextTabId);
    setPreference(tx, 'splitTabId', '');
    return nextTabId;
  }, { behavior: 'immediate' });
}

export function importArcSpaces(db: NodeSQLiteDatabase, imported: ImportedArcSpace[]) {
  const colors = ['#9b8afb', '#ef8d75', '#57bba7', '#e4b95e', '#70a6e8', '#cf78b5'];
  return db.transaction((tx) => {
    const existing = tx.$count(spaces).sync();
    let tabCount = 0;
    let folderCount = 0;
    for (const [index, source] of imported.entries()) {
      const space = createSpace(tx, source.name, source.color ?? colors[(existing + index) % colors.length]);
      const folderIDs = new Map<string, string>();
      for (const folder of source.folders) {
        const id = randomUUID();
        tx.insert(folders).values({
          id, spaceId: space.id, name: folder.name, pinned: folder.pinned, position: folder.position,
          parentId: folder.parentSourceId ? folderIDs.get(folder.parentSourceId) : null, createdAt: Date.now()
        }).run();
        folderIDs.set(folder.sourceId, id);
        folderCount++;
      }
      // Bound the number of SQLite parameters even when importing a large sidebar.
      const batchSize = 100;
      for (let start = 0; start < source.tabs.length; start += batchSize) {
        const batch = source.tabs.slice(start, start + batchSize).map((tab) => ({
          id: randomUUID(), spaceId: space.id, title: tab.title, url: tab.url, pinned: tab.pinned,
          favorite: tab.favorite, folderId: tab.folderSourceId ? folderIDs.get(tab.folderSourceId) : null,
          position: tab.position, createdAt: Date.now(), lastActiveAt: tab.lastActiveAt
        }));
        tx.insert(tabs).values(batch).run();
        tabCount += batch.length;
      }
    }
    return { spaces: imported.length, folders: folderCount, tabs: tabCount };
  }, { behavior: 'immediate' });
}
