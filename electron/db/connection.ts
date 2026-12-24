import { join } from 'node:path';
import { sql } from 'drizzle-orm';
import { drizzle, type NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';
import { migrate } from 'drizzle-orm/node-sqlite/migrator';

/**
 * Pre-Drizzle profiles can have any subset of these six columns. SQLite has no
 * ADD COLUMN IF NOT EXISTS, so finish the old upgrades before the baseline.
 * Missing tables are created by the baseline itself.
 */
function upgradeLegacyBrowser(db: NodeSQLiteDatabase) {
  if (db.get('PRAGMA table_info(__drizzle_migrations)')) return;

  db.transaction((tx) => {
    function columns(table: string) {
      return new Set(tx.all<{ name: string }>(sql`PRAGMA table_info(${sql.identifier(table)})`).map((row) => row.name));
    }

    const spaces = columns('spaces');
    if (spaces.size && !spaces.has('theme')) tx.run('ALTER TABLE spaces ADD COLUMN theme TEXT');

    const tabs = columns('tabs');
    if (tabs.size && !tabs.has('favorite')) tx.run('ALTER TABLE tabs ADD COLUMN favorite INTEGER NOT NULL DEFAULT 0');
    if (tabs.size && !tabs.has('folder_id')) tx.run('ALTER TABLE tabs ADD COLUMN folder_id TEXT');
    if (tabs.size && !tabs.has('archived')) tx.run('ALTER TABLE tabs ADD COLUMN archived INTEGER NOT NULL DEFAULT 0');

    const folders = columns('folders');
    if (folders.size && !folders.has('parent_id')) tx.run('ALTER TABLE folders ADD COLUMN parent_id TEXT REFERENCES folders(id) ON DELETE SET NULL');
    if (folders.size && !folders.has('pinned')) tx.run('ALTER TABLE folders ADD COLUMN pinned INTEGER NOT NULL DEFAULT 1');
  }, { behavior: 'immediate' });
}

export function openDatabase(filePath: string, store: 'browser' | 'vault') {
  const db = drizzle(filePath, { logger: false, paramsInErrors: false });
  try {
    db.run('PRAGMA journal_mode = WAL');
    db.run('PRAGMA foreign_keys = ON');
    if (store === 'browser') upgradeLegacyBrowser(db);
    // The packaged app and local builds both keep drizzle/ beside dist-electron/.
    migrate(db, { migrationsFolder: join(__dirname, '../../../drizzle', store) });
    return db;
  } catch (error) {
    db.$client.close();
    throw error;
  }
}
