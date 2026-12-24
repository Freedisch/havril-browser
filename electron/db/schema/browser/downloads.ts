import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { DownloadEntry } from '../../../../shared/types';

export const downloads = sqliteTable('downloads', {
  id: text('id').primaryKey(),
  url: text('url').notNull(),
  filename: text('filename').notNull(),
  path: text('path'),
  state: text('state').$type<DownloadEntry['state']>().notNull(),
  totalBytes: integer('total_bytes').notNull(),
  receivedBytes: integer('received_bytes').notNull(),
  startedAt: integer('started_at').notNull(),
  updatedAt: integer('updated_at').notNull()
});
