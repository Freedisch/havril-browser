import { app, dialog, type BrowserWindow } from 'electron';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ArcImportResult } from '../../../shared/api';
import type { BrowserDatabase } from '../../db/database';
import { parseArcSidebar } from './arc-importer';

/** Asks for Arc's sidebar file and copies its Spaces, folders and tabs. Arc's own files are only read. */
export async function importArcSidebar(window: BrowserWindow, db: BrowserDatabase): Promise<ArcImportResult> {
  const defaultPath = join(app.getPath('appData'), 'Arc', 'StorableSidebar.json');
  const result = await dialog.showOpenDialog(window, {
    title: 'Import current Arc sidebar', defaultPath,
    buttonLabel: 'Import current sidebar', properties: ['openFile'], filters: [{ name: 'Arc Sidebar', extensions: ['json'] }]
  });
  if (result.canceled || !result.filePaths[0]) return { canceled: true, spaces: 0, folders: 0, tabs: 0 };
  const parsed = parseArcSidebar(JSON.parse(await readFile(result.filePaths[0], 'utf8')));
  return { canceled: false, ...db.importArcSpaces(parsed) };
}
