import { eq } from 'drizzle-orm';
import type { NodeSQLiteDatabase } from 'drizzle-orm/node-sqlite';
import { preferences } from '../schema/browser/preferences';

export function getPreference(db: NodeSQLiteDatabase, key: string) {
  return db.select({ value: preferences.value }).from(preferences).where(eq(preferences.key, key)).get()?.value;
}

export function setPreference(db: NodeSQLiteDatabase, key: string, value: string) {
  db.insert(preferences).values({ key, value }).onConflictDoUpdate({ target: preferences.key, set: { value } }).run();
}
