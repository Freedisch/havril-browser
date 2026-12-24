import { desc } from 'drizzle-orm';
import type { NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';
import type { DownloadEntry } from '../../../shared/types';
import { downloads } from '../schema/browser/downloads';

export function upsertDownload(db: NodeSQLiteDatabase, download: DownloadEntry) {
  const { path, state, totalBytes, receivedBytes, updatedAt } = download;
  db.insert(downloads).values(download).onConflictDoUpdate({
    target: downloads.id,
    set: { path: path ?? null, state, totalBytes, receivedBytes, updatedAt }
  }).run();
}

export function listDownloads(db: NodeSQLiteDatabase, limit: number): DownloadEntry[] {
  return db.select().from(downloads).orderBy(desc(downloads.startedAt)).limit(limit).all()
    .map((row) => ({ ...row, path: row.path || undefined }));
}
