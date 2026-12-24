import { app } from 'electron';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';

const DATABASE = join('data', 'northstar.sqlite');

/** Decides where Havril keeps its data. Call it before the app is ready, before anything reads `userData`. */
export function chooseProfile() {
  if (process.env.NORTHSTAR_CAPTURE_PATH) {
    const captureProfile = join(app.getPath('temp'), 'havril-capture-profile');
    app.setPath('userData', captureProfile);
    app.setPath('sessionData', captureProfile);
    return;
  }
  // Reuse an existing installation's database and Chromium partitions in place.
  const appData = app.getPath('appData');
  const currentProfile = app.getPath('userData');
  const hasDatabase = (profile: string) => existsSync(join(profile, DATABASE));
  if (!app.commandLine.hasSwitch('user-data-dir') && currentProfile === join(appData, 'Havril') && !hasDatabase(currentProfile)) {
    const previousProfile = ['Northstar', 'arc-independent'].map((name) => join(appData, name)).find(hasDatabase);
    if (previousProfile) {
      app.setPath('userData', previousProfile);
      app.setPath('sessionData', previousProfile);
    }
  }
}

/** The SQLite file for the chosen profile. Its folder is created if needed. */
export function databasePath() {
  const path = join(app.getPath('userData'), DATABASE);
  mkdirSync(dirname(path), { recursive: true });
  return path;
}

/** Saved passwords and passkeys, kept apart from browsing data. */
export function credentialsPath() {
  return join(dirname(databasePath()), 'credentials.sqlite');
}
