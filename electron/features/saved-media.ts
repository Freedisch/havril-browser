import type { MediaType, SavedMediaPermission } from '../../shared/types';
import type { BrowserDatabase } from '../db/database';

const preference = (partition: string) => 'permissions.media.' + partition;

function valid(value: unknown): value is SavedMediaPermission {
  if (!value || typeof value !== 'object' || !('origin' in value) || !('device' in value)) return false;
  const { origin, device } = value;
  return typeof origin === 'string' && /^https?:\/\//.test(origin) && URL.parse(origin)?.origin === origin
    && (device === 'audio' || device === 'video');
}

/** Persistent decisions for top-level pages. Match the complete origin, including scheme and port. */
export class SavedMediaPermissions {
  private readonly spaces = new Map<string, SavedMediaPermission[]>();

  constructor(private readonly db: Pick<BrowserDatabase, 'getPreference' | 'setPreference'>) {}

  list(partition: string): readonly SavedMediaPermission[] {
    const cached = this.spaces.get(partition);
    if (cached) return cached;
    let entries: SavedMediaPermission[] = [];
    try {
      const saved: unknown = JSON.parse(this.db.getPreference(preference(partition)) ?? '[]');
      if (Array.isArray(saved)) entries = saved.filter(valid);
    } catch { /* A damaged preference grants no access. */ }
    this.spaces.set(partition, entries);
    return entries;
  }

  has(partition: string, origin: string, device: MediaType) {
    return this.list(partition).some(entry => entry.origin === origin && entry.device === device);
  }

  remember(partition: string, origin: string, devices: MediaType[]) {
    const entries = [...this.list(partition)];
    for (const device of new Set(devices)) {
      if (!valid({ origin, device })) throw new Error('Invalid media permission');
      if (!this.has(partition, origin, device)) entries.push({ origin, device });
    }
    this.save(partition, entries);
  }

  remove(partition: string, origin: string, device: MediaType) {
    this.save(partition, this.list(partition).filter(entry => entry.origin !== origin || entry.device !== device));
  }

  clear(partition: string) {
    this.db.setPreference(preference(partition), '[]');
    this.spaces.delete(partition);
  }

  private save(partition: string, entries: SavedMediaPermission[]) {
    this.db.setPreference(preference(partition), JSON.stringify(entries));
    this.spaces.set(partition, entries);
  }
}
