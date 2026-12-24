import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BrowserImportReport, CredentialImportResult } from '../../../shared/credentials';
import { BrowserImports } from './browser-imports';
import { BrowserKeyError, type ChromiumProfile } from './import-chromium';
import { CredentialSettingsStore } from './settings';

const browser = (id: string, name: string) => ({ id, name, folder: name, keychainService: `${name} Safe Storage`, keychainAccount: name });
const ARC = browser('arc', 'Arc');
const BRAVE = browser('brave', 'Brave');
const profile = (b: typeof ARC, folder: string, name: string): ChromiumProfile => ({ id: `${b.id}:${folder}`, browser: b, name, files: [] });
const PROFILES = [profile(ARC, 'Default', 'Personal'), profile(ARC, 'Profile 1', 'Work'), profile(BRAVE, 'Default', 'Brave')];

function setUp(options: { keyFails?: Record<string, BrowserKeyError>; keychainModule?: boolean } = {}) {
  /** When each stand-in profile's password file last changed. */
  const modified = new Map<string, number>(PROFILES.map((p) => [p.id, 1000]));
  const preferences = new Map<string, string>();
  const settings = new CredentialSettingsStore({ getPreference: (key) => preferences.get(key), setPreference: (key, value) => { preferences.set(key, value); } });
  const keyReads: string[] = [];
  const imported: string[] = [];
  const reports: BrowserImportReport[] = [];
  const events = { published: 0, changed: 0, settingsOpened: 0 };
  const importer = {
    profiles: async () => PROFILES,
    importProfile: async (target: ChromiumProfile, { keys = new Map<string, Buffer>(), commandLine = true } = {}): Promise<CredentialImportResult> => {
      assert.equal(commandLine, false, 'Havril never uses `security` on its own');
      if (!keys.has(target.browser.id)) {
        keyReads.push(target.browser.id);
        const failure = options.keyFails?.[target.browser.id];
        if (failure) throw failure;
        keys.set(target.browser.id, Buffer.alloc(16));
      }
      imported.push(target.id);
      return { canceled: false, passwords: 2, passkeys: 0, unchanged: 0, skipped: 0 };
    }
  };
  const imports = new BrowserImports(importer, settings, {
    publish: () => { events.published += 1; },
    changed: () => { events.changed += 1; },
    imported: (report) => { reports.push(report); },
    openSettings: () => { events.settingsOpened += 1; }
  }, () => options.keychainModule ?? true, async (target) => modified.get(target.id) ?? 0);
  return { imports, settings, keyReads, imported, reports, events, preferences, modified };
}

test('at first launch Havril offers to import, once', async () => {
  const { imports, settings, events, imported } = setUp();
  await imports.atLaunch();
  assert.deepEqual(imports.offer?.map((source) => source.id), PROFILES.map((p) => p.id));
  assert.equal(events.published, 1);
  assert.equal(imported.length, 0, 'nothing is read before the user answers');
  await imports.answerOffer('dismiss');
  assert.equal(imports.offer, undefined);
  assert.equal(settings.get().importOffered, true);
  assert.equal(settings.get().autoImport, false);
  await imports.atLaunch();
  assert.equal(imports.offer, undefined, 'the offer does not come back');
});

test('accepting the offer imports now and at every launch, reading each browser key once per run', async () => {
  const { imports, settings, keyReads, imported, reports } = setUp();
  await imports.atLaunch();
  await imports.answerOffer('import');
  assert.equal(settings.get().autoImport, true);
  assert.deepEqual(keyReads, ['arc', 'brave']);
  assert.deepEqual(imported, PROFILES.map((p) => p.id));
  assert.equal(reports.length, 1);
  assert.equal(reports[0].passwords, 6);
  assert.deepEqual(reports[0].browsers, ['Arc', 'Brave']);
  assert.equal(settings.lastImport?.passwords, 6);

  // A launch where no browser's passwords changed reads no key and says nothing.
  keyReads.length = 0;
  imported.length = 0;
  await imports.atLaunch();
  assert.deepEqual(keyReads, []);
  assert.equal(reports.length, 1);
  assert.equal(settings.lastImport?.passwords, 6, 'the last real import stays on record');
});

test('at launch only profiles whose passwords changed are read', async () => {
  const { imports, settings, keyReads, imported, reports, modified } = setUp();
  settings.update({ importOffered: true, autoImport: true, importFrom: PROFILES.map((p) => p.id) });
  await imports.atLaunch();
  assert.deepEqual(imported, PROFILES.map((p) => p.id));
  keyReads.length = 0;
  imported.length = 0;
  modified.set('arc:Profile 1', 2000);
  await imports.atLaunch();
  assert.deepEqual(imported, ['arc:Profile 1']);
  assert.deepEqual(keyReads, ['arc']);
  assert.equal(reports.length, 2, 'new passwords are announced');
  // Import now, from Settings, reads every chosen profile whatever changed.
  imported.length = 0;
  await imports.run({ commandLine: false });
  assert.deepEqual(imported, PROFILES.map((p) => p.id));
});

test('choosing opens Settings without importing', async () => {
  const { imports, settings, imported, events } = setUp();
  await imports.atLaunch();
  await imports.answerOffer('choose');
  assert.equal(events.settingsOpened, 1);
  assert.equal(settings.get().importOffered, true);
  assert.equal(imported.length, 0);
});

test('only the chosen profiles are imported', async () => {
  const { imports, settings, imported, keyReads } = setUp();
  settings.update({ importOffered: true, autoImport: true, importFrom: ['arc:Profile 1', 'gone:Default'] });
  await imports.atLaunch();
  assert.deepEqual(imported, ['arc:Profile 1']);
  assert.deepEqual(keyReads, ['arc']);
});

test('a browser whose key macOS refused is dropped, so Havril stops asking', async () => {
  const { imports, settings, imported, reports } = setUp({ keyFails: { arc: new BrowserKeyError('No.', 'denied') } });
  settings.update({ importOffered: true, autoImport: true, importFrom: PROFILES.map((p) => p.id) });
  await imports.atLaunch();
  assert.deepEqual(imported, ['brave:Default'], 'Arc\'s second profile is not tried after the key was refused');
  assert.deepEqual(settings.get().importFrom, ['brave:Default']);
  assert.equal(reports[0].failures.length, 1);
  assert.equal(reports[0].failures[0].denied, true);
  assert.match(reports[0].failures[0].message, /stopped importing from Arc/);
});

test('other key failures are reported but keep the browser chosen', async () => {
  const { imports, settings, reports } = setUp({ keyFails: { brave: new BrowserKeyError('Locked.', 'failed') } });
  settings.update({ importOffered: true, autoImport: true, importFrom: PROFILES.map((p) => p.id) });
  await imports.atLaunch();
  assert.deepEqual(settings.get().importFrom, PROFILES.map((p) => p.id));
  assert.deepEqual(reports[0].failures, [{ browser: 'Brave', message: 'Locked.', denied: false }]);
});

test('without Havril\'s keychain module nothing happens on its own', async () => {
  const { imports, settings, imported, events } = setUp({ keychainModule: false });
  await imports.atLaunch();
  assert.equal(imports.offer, undefined);
  settings.update({ importOffered: true, autoImport: true, importFrom: ['arc:Default'] });
  await imports.atLaunch();
  assert.equal(imported.length, 0);
  assert.equal(events.published, 0);
});

test('a quiet launch with nothing new says nothing', async () => {
  const { imports, settings, reports } = setUp();
  settings.update({ importOffered: true, autoImport: false, importFrom: ['arc:Default'] });
  await imports.atLaunch();
  assert.equal(reports.length, 0);
});

test('overlapping runs share one import', async () => {
  const { imports, settings, keyReads } = setUp();
  settings.update({ importOffered: true, importFrom: ['arc:Default'] });
  const [first, second] = await Promise.all([imports.run({ commandLine: false }), imports.run({ commandLine: false })]);
  assert.equal(first, second);
  assert.deepEqual(keyReads, ['arc']);
});
