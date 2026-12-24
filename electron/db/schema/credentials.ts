import { blob, index, integer, sqliteTable, text, unique } from 'drizzle-orm/sqlite-core';

export const logins = sqliteTable('logins', {
  id: text('id').primaryKey(),
  origin: text('origin').notNull(),
  username: text('username').notNull(),
  password: blob('password', { mode: 'buffer' }).notNull(),
  title: text('title'),
  createdAt: integer('created_at').notNull(),
  updatedAt: integer('updated_at').notNull(),
  lastUsedAt: integer('last_used_at'),
  timesUsed: integer('times_used').notNull().default(0),
  source: text('source').notNull()
}, (table) => [unique().on(table.origin, table.username)]);

export const passkeys = sqliteTable('passkeys', {
  id: text('id').primaryKey(),
  rpId: text('rp_id').notNull(),
  rpName: text('rp_name'),
  userHandle: text('user_handle').notNull(),
  userName: text('user_name').notNull(),
  userDisplayName: text('user_display_name'),
  algorithm: integer('algorithm').notNull(),
  privateKey: blob('private_key', { mode: 'buffer' }).notNull(),
  signCount: integer('sign_count').notNull().default(0),
  backupEligible: integer('backup_eligible', { mode: 'boolean' }).notNull().default(true),
  backupState: integer('backup_state', { mode: 'boolean' }).notNull().default(false),
  createdAt: integer('created_at').notNull(),
  lastUsedAt: integer('last_used_at'),
  source: text('source').notNull()
}, (table) => [index('passkeys_rp_id').on(table.rpId)]);

export const neverSave = sqliteTable('never_save', {
  origin: text('origin').primaryKey(),
  addedAt: integer('added_at').notNull()
});
