import { app, type Session } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { DownloadEntry } from '../../shared/types';
import type { BrowserDatabase } from '../db/database';

/** A path in `directory` that no file has yet. */
export function uniqueDownloadPath(directory: string, filename: string) {
  const safeName = basename(filename) || 'download';
  const initial = join(directory, safeName);
  if (!existsSync(initial)) return initial;
  const extension = extname(safeName);
  const stem = safeName.slice(0, safeName.length - extension.length);
  return join(directory, `${stem}-${Date.now()}${extension}`);
}

/** Saves every download to the system Downloads folder and records its progress. */
export class Downloads {
  constructor(private readonly db: BrowserDatabase, private readonly changed: () => void) {}

  attach(spaceSession: Session) {
    spaceSession.on('will-download', (_event, item) => {
      const id = randomUUID();
      const startedAt = Date.now();
      const savePath = uniqueDownloadPath(app.getPath('downloads'), item.getFilename());
      item.setSavePath(savePath);
      const persist = (state: DownloadEntry['state']) => {
        this.db.upsertDownload({
          id, url: item.getURL(), filename: item.getFilename(), path: item.getSavePath() || savePath, state,
          totalBytes: item.getTotalBytes(), receivedBytes: item.getReceivedBytes(), startedAt, updatedAt: Date.now()
        });
        this.changed();
      };
      persist('progressing');
      item.on('updated', (_downloadEvent, state) => persist(state));
      item.once('done', (_downloadEvent, state) => persist(state));
    });
  }
}
