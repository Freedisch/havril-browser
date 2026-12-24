import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { spaces } from './spaces';

export const tabs = sqliteTable('tabs', {
  id: text('id').primaryKey(),
  spaceId: text('space_id').notNull().references(() => spaces.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  url: text('url').notNull(),
  favicon: text('favicon'),
  pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
  favorite: integer('favorite', { mode: 'boolean' }).notNull().default(false),
  folderId: text('folder_id'),
  position: integer('position').notNull(),
  createdAt: integer('created_at').notNull(),
  lastActiveAt: integer('last_active_at').notNull(),
  archived: integer('archived', { mode: 'boolean' }).notNull().default(false)
});
