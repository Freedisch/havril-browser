import { desc } from 'drizzle-orm';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

export const history = sqliteTable('history', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  tabId: text('tab_id'),
  url: text('url').notNull(),
  title: text('title').notNull(),
  visitedAt: integer('visited_at').notNull()
}, (table) => [index('history_visited_at').on(desc(table.visitedAt))]);
