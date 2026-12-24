import { and, desc, eq, inArray, notInArray } from 'drizzle-orm';
import type { NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';
import type { HistoryEntry } from '../../../shared/types';
import { history } from '../schema/browser/history';

export function recordHistory(db: NodeSQLiteDatabase, tabId: string, url: string, title: string) {
  if (!url.startsWith('http://') && !url.startsWith('https://')) return;
  const now = Date.now();
  const latest = db.select({ id: history.id, url: history.url, visitedAt: history.visitedAt })
    .from(history).where(eq(history.tabId, tabId)).orderBy(desc(history.visitedAt)).limit(1).get();
  if (latest?.url === url && now - latest.visitedAt < 10_000) {
    db.update(history).set({ title: title || url, visitedAt: now }).where(eq(history.id, latest.id)).run();
  } else {
    db.insert(history).values({ tabId, url, title: title || url, visitedAt: now }).run();
    const recent = db.select({ id: history.id }).from(history).orderBy(desc(history.visitedAt)).limit(5000);
    db.delete(history).where(notInArray(history.id, recent)).run();
  }
}

export function updateLatestHistoryTitle(db: NodeSQLiteDatabase, tabId: string, url: string, title: string) {
  const latest = db.select({ id: history.id }).from(history).where(and(eq(history.tabId, tabId), eq(history.url, url)))
    .orderBy(desc(history.visitedAt)).limit(1);
  db.update(history).set({ title: title || url }).where(inArray(history.id, latest)).run();
}

export function listHistory(db: NodeSQLiteDatabase, limit: number): HistoryEntry[] {
  return db.select().from(history).orderBy(desc(history.visitedAt)).limit(limit).all()
    .map((row) => ({ ...row, tabId: row.tabId || undefined }));
}
