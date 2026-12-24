import { stat } from 'node:fs/promises';
import type { BrowserImportReport, CredentialImportSource } from '../../../shared/credentials';
import { BrowserKeyError, type ChromiumProfile } from './import-chromium';
import type { CredentialManager } from './manager';
import { nativeKeychain } from './native-keychain';
import type { CredentialSettingsStore } from './settings';

/** When the profile's password files last changed. Reading it touches neither the files' contents nor the keychain. */
async function lastModified(profile: ChromiumProfile) {
  const times = await Promise.all(profile.files.map((file) => stat(file).then((info) => info.mtimeMs, () => 0)));
  return Math.max(0, ...times);
}

/** What importing needs from the browser profiles and the vault. CredentialManager provides it. */
type Importer = Pick<CredentialManager, 'profiles' | 'importProfile'>;

interface Events {
  /** The offer appeared or went away. */
  publish(): void;
  /** The vault changed. */
  changed(): void;
  /** Tells the user how an import they didn't start went. */
  imported(report: BrowserImportReport): void;
  openSettings(): void;
}

/**
 * Importing passwords from other browsers without being asked each time. At launch Havril offers it once, then imports
 * from the profiles chosen in Settings each time it opens. Each browser's key is read through Havril's own keychain
 * module, never `security`, so "Always Allow" on macOS's prompt trusts Havril alone.
 */
export class BrowserImports {
  /** The profiles Havril offers to import from, until the user answers. */
  offer?: CredentialImportSource[];
  private running?: Promise<BrowserImportReport>;

  constructor(
    private readonly importer: Importer,
    private readonly settings: CredentialSettingsStore,
    private readonly events: Events,
    private readonly keychainModule = () => Boolean(nativeKeychain()),
    private readonly modifiedAt: (profile: ChromiumProfile) => Promise<number> = lastModified
  ) {}

  /** Whether Havril can import on its own: it needs its keychain module. */
  get automatic() { return this.keychainModule(); }

  /** At launch: the one-time offer, or the automatic import the user turned on. */
  async atLaunch() {
    if (!this.automatic) return;
    const settings = this.settings.get();
    if (!settings.importOffered) {
      const profiles = await this.importer.profiles();
      if (profiles.length) {
        this.offer = profiles.map((profile) => ({ id: profile.id, browser: profile.browser.name, profile: profile.name }));
        this.events.publish();
      }
      return;
    }
    if (!settings.autoImport || !settings.importFrom.length) return;
    // Profiles whose passwords haven't changed are skipped, so an ordinary launch doesn't ask the keychain at all.
    const report = await this.run({ commandLine: false, onlyChanged: true });
    if (report.passwords || report.failures.length) this.events.imported(report);
  }

  async answerOffer(action: 'import' | 'choose' | 'dismiss') {
    const offered = this.offer ?? [];
    this.offer = undefined;
    this.events.publish();
    if (action !== 'import') {
      this.settings.update({ importOffered: true });
      if (action === 'choose') this.events.openSettings();
      return;
    }
    this.settings.update({ importOffered: true, autoImport: true, importFrom: offered.map((source) => source.id) });
    this.events.imported(await this.run({ commandLine: false }));
  }

  /**
   * Imports from the profiles chosen in Settings. Runs once at a time. A browser whose key macOS refused is taken off
   * the list, so Havril doesn't ask again at every launch.
   */
  run({ commandLine = true, onlyChanged = false } = {}): Promise<BrowserImportReport> {
    this.running ??= this.importChosen(commandLine, onlyChanged).finally(() => { this.running = undefined; });
    return this.running;
  }

  private async importChosen(commandLine: boolean, onlyChanged: boolean): Promise<BrowserImportReport> {
    const chosen = new Set(this.settings.get().importFrom);
    const marks = this.settings.importMarks;
    const profiles = (await this.importer.profiles()).filter((profile) => chosen.has(profile.id));
    const report: BrowserImportReport = { at: Date.now(), passwords: 0, browsers: [], failures: [] };
    const keys = new Map<string, Buffer>();
    const unreadable = new Set<string>();
    const refused = new Set<string>();
    for (const profile of profiles) {
      if (unreadable.has(profile.browser.id)) continue;
      // Measured before reading, so a change made during the import is picked up next time.
      const modified = await this.modifiedAt(profile);
      if (onlyChanged && marks[profile.id] !== undefined && modified <= marks[profile.id]) continue;
      try {
        const result = await this.importer.importProfile(profile, { keys, commandLine });
        marks[profile.id] = modified;
        report.passwords += result.passwords;
        if (!report.browsers.includes(profile.browser.name)) report.browsers.push(profile.browser.name);
      } catch (error) {
        report.failures.push(this.failure(profile, error));
        // Without the key, the browser's other profiles can't be read either.
        if (error instanceof BrowserKeyError) unreadable.add(profile.browser.id);
        if (error instanceof BrowserKeyError && error.reason === 'denied') refused.add(profile.browser.id);
      }
    }
    if (refused.size) {
      this.settings.update({ importFrom: this.settings.get().importFrom.filter((id) => !refused.has(id.split(':')[0])) });
    }
    this.settings.importMarks = marks;
    // A launch that found nothing changed keeps the last real import on record.
    if (report.browsers.length || report.failures.length) this.settings.lastImport = report;
    if (report.passwords) this.events.changed();
    return report;
  }

  private failure(profile: ChromiumProfile, error: unknown): BrowserImportReport['failures'][number] {
    const { name } = profile.browser;
    if (error instanceof BrowserKeyError && error.reason === 'denied') {
      return { browser: name, denied: true, message: `macOS didn’t let Havril read ${name}’s passwords, so Havril stopped importing from ${name}.` };
    }
    return { browser: name, denied: false, message: error instanceof Error ? error.message : `Havril couldn’t import from ${name}.` };
  }
}
