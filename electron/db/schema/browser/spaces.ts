import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { SpaceTheme } from '../../../../shared/space-theme';

export const spaces = sqliteTable('spaces', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  color: text('color').notNull(),
  position: integer('position').notNull(),
  theme: text('theme', { mode: 'json' }).$type<SpaceTheme>()
});

export const pendingSpaceCleanup = sqliteTable('pending_space_cleanup', {
  spaceId: text('space_id').primaryKey()
});
