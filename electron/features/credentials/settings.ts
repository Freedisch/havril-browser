import { credentialSettings, type BrowserImportReport, type CredentialSettings } from '../../../shared/credentials';

/** Where settings live: BrowserDatabase's preferences, or a map in tests. */
export interface PreferenceStore {
  getPreference(key: string): string | undefined;
  setPreference(key: string, value: string): void;
}

const SETTINGS = 'credentials.settings';
const LAST_IMPORT = 'credentials.last-browser-import';
const IMPORT_MARKS = 'credentials.browser-import-marks';

const parse = (text: string | undefined): unknown => {
  try { return text ? JSON.parse(text) : undefined; } catch { return undefined; }
};

/** The password settings from the Settings pop-up, kept with Havril's other preferences. */
export class CredentialSettingsStore {
  private current: CredentialSettings;

  constructor(private readonly store: PreferenceStore) {
    this.current = credentialSettings(parse(store.getPreference(SETTINGS)));
  }

  get(): CredentialSettings { return this.current; }

  /** Applies the valid part of `changes` and saves the result. */
  update(changes: unknown): CredentialSettings {
    this.current = credentialSettings(changes, this.current);
    this.store.setPreference(SETTINGS, JSON.stringify(this.current));
    return this.current;
  }

  get lastImport(): BrowserImportReport | undefined {
    const report = parse(this.store.getPreference(LAST_IMPORT)) as BrowserImportReport | undefined;
    return report && typeof report.at === 'number' && Array.isArray(report.browsers) && Array.isArray(report.failures) ? report : undefined;
  }

  set lastImport(report: BrowserImportReport | undefined) {
    this.store.setPreference(LAST_IMPORT, report ? JSON.stringify(report) : '');
  }

  /** When each browser profile's password file had last changed at its last import, by profile id. */
  get importMarks(): Record<string, number> {
    const marks = parse(this.store.getPreference(IMPORT_MARKS));
    if (!marks || typeof marks !== 'object' || Array.isArray(marks)) return {};
    return Object.fromEntries(Object.entries(marks).filter((entry): entry is [string, number] => typeof entry[1] === 'number'));
  }

  set importMarks(marks: Record<string, number>) {
    this.store.setPreference(IMPORT_MARKS, JSON.stringify(marks));
  }
}
