import assert from 'node:assert/strict';
import { createCipheriv, createDecipheriv, createHash, createPublicKey, randomBytes, verify } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Services } from '../app/services';
import { NEW_TAB_URL } from '../browser/new-tab-page';
import { CredentialVault } from '../db/vault';
import type { ChromiumProfile } from '../features/credentials/import-chromium';
import { DEFAULT_CREDENTIAL_SETTINGS } from '../../shared/credentials';

/** The capture run keeps credentials in memory, sealed with a key that dies with it, so it never touches the keychain. */
export function captureVault() {
  const key = randomBytes(32);
  return new CredentialVault(':memory:', {
    encrypt: async (plain) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), body]);
    },
    decrypt: async (sealed) => {
      const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
      decipher.setAuthTag(sealed.subarray(12, 28));
      return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8');
    }
  });
}

const PAGE = `<!doctype html><meta charset="utf-8"><title>Sign in</title>
<form id="login" action="/signed-in" method="post" style="display:grid;gap:8px;width:240px;padding:20px">
  <input id="user" name="username" autocomplete="username">
  <input id="pass" type="password" name="password" autocomplete="current-password">
  <button id="go" type="submit" style="height:36px">Sign in</button>
</form>
<input id="passkey-user" autocomplete="username webauthn" style="margin:20px;width:240px">`;

const b64 = (text: string) => Buffer.from(text, 'base64url');
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor<T>(what: string, check: () => T | Promise<T>, timeout = 5000): Promise<NonNullable<T>> {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const value = await check();
    if (value) return value as NonNullable<T>;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** Checks a signed-in answer the way the website's server would. */
function checkAssertion(json: { id: string; response: Record<string, string> }, publicKey: Buffer, origin: string, challenge: Buffer) {
  const clientData = JSON.parse(b64(json.response.clientDataJSON).toString('utf8'));
  const signed = Buffer.concat([b64(json.response.authenticatorData), createHash('sha256').update(b64(json.response.clientDataJSON)).digest()]);
  const key = createPublicKey({ key: publicKey, format: 'der', type: 'spki' });
  return clientData.type === 'webauthn.get' && clientData.origin === origin && clientData.challenge === challenge.toString('base64url')
    && b64(json.response.authenticatorData).subarray(0, 32).equals(createHash('sha256').update('localhost').digest())
    && verify('sha256', signed, key, b64(json.response.signature));
}

/**
 * Drives a real page through saving a password, filling it, creating a passkey and signing in with it from a dialog and
 * from the page's username field. Events come in as real input, as the page preload only trusts those.
 */
export async function runCredentialChecks({ shell, tabs, db, vault, credentialPrompts, credentialSettings, verifier }: Services, capturePath: (suffix: string) => string) {
  const agents = new Set<string | undefined>();
  const languages = new Set<string | undefined>();
  const hints = new Map<string, Array<string | string[] | undefined>>();
  const server = createServer((request, response) => {
    const headers = request.headers;
    agents.add(headers['user-agent']);
    languages.add(headers['accept-language']);
    hints.set(request.url ?? '', [headers['sec-ch-ua'], headers['sec-ch-ua-mobile'], headers['sec-ch-ua-platform']]);
    if (request.url === '/worker.js') {
      response.setHeader('content-type', 'text/javascript');
      response.end(`self.onmessage = event => event.waitUntil(
        fetch('/refresh', { method: 'POST' }).then(reply => event.source.postMessage(reply.ok && navigator.userAgent))
      )`);
      return;
    }
    if (request.url === '/signin' || request.url === '/refresh') {
      request.resume();
      response.writeHead(request.method === 'POST' && headers.cookie?.includes('fixture=ready') ? 200 : 403);
      response.end();
      return;
    }
    if (request.url === '/') response.setHeader('Set-Cookie', 'fixture=ready; HttpOnly; SameSite=Lax; Path=/');
    response.setHeader('content-type', 'text/html; charset=utf-8');
    if (request.url === '/chooser') {
      response.end('<form method="post" action="/callback"><button>Choose account</button></form>');
      return;
    }
    if (request.url === '/callback' && request.method === 'POST') {
      request.resume();
      response.end(`<script>window.opener.postMessage('signed in', ${JSON.stringify(origin)}); window.close()</script>`);
      return;
    }
    if (request.method === 'POST') { request.resume(); response.end('<!doctype html><title>Signed in</title><p>Signed in.</p>'); return; }
    response.end(PAGE);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://localhost:${(server.address() as AddressInfo).port}`;
  // Stand in for Touch ID, which a scripted run can't answer.
  Object.defineProperty(verifier, 'available', { configurable: true, get: () => true });
  verifier.verify = async () => true;
  const contents = tabs.focusedView()!.webContents;
  const results: Record<string, boolean> = {};
  // The capture profile outlives a run, so start from the defaults whatever an earlier run left.
  credentialSettings.update(DEFAULT_CREDENTIAL_SETTINGS);
  try {
    const page = (script: string) => contents.executeJavaScript(script, true);
    const click = async (selector: string) => {
      const box = await page(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
      // A pointer that arrives first, as a real one does; a fresh page can drop a click that comes from nowhere.
      contents.sendInputEvent({ type: 'mouseMove', x: box.x, y: box.y });
      await sleep(100);
      contents.sendInputEvent({ type: 'mouseDown', x: box.x, y: box.y, button: 'left', clickCount: 1 });
      contents.sendInputEvent({ type: 'mouseUp', x: box.x, y: box.y, button: 'left', clickCount: 1 });
    };
    const key = (keyCode: string) => {
      contents.sendInputEvent({ type: 'keyDown', keyCode });
      contents.sendInputEvent({ type: 'keyUp', keyCode });
    };
    const menuShows = (field: string) => waitFor(`the menu under ${field}`, () => page(`Boolean(document.querySelector('havril-autofill'))`));
    const prompt = <K extends string>(kind: K) => waitFor(`a ${kind} prompt`, () => credentialPrompts.current?.kind === kind ? credentialPrompts.current : undefined);
    const load = async () => { await contents.loadURL(`${origin}/`); contents.focus(); };

    // The navigation, API call, background refresh and provider popup must belong to the same browser.
    await load();
    const identity = await Promise.race([page(`(async () => {
      const signedIn = await fetch('/signin', { method: 'POST' });
      const registration = await navigator.serviceWorker.register('/worker.js');
      try {
        const { active } = await navigator.serviceWorker.ready;
        const worker = new Promise(resolve => {
          navigator.serviceWorker.addEventListener('message', event => resolve(event.data), { once: true });
        });
        active.postMessage('refresh');
        return { signedIn: signedIn.ok, agent: navigator.userAgent, language: navigator.language, worker: await worker };
      } finally { await registration.unregister(); }
    })()`), sleep(8000).then(() => { throw new Error('Timed out waiting for the sign-in worker'); })]);
    assert.ok(identity.signedIn);
    assert.equal(identity.worker, identity.agent);
    assert.equal(identity.agent.includes(` Chrome/${process.versions.chrome.split('.')[0]}.0.0.0 `), true);
    assert.doesNotMatch(identity.agent, / (Havril|Electron)\//);
    assert.ok(hints.has('/refresh'));
    assert.deepEqual(hints.get('/'), hints.get('/signin'));
    assert.match(String(hints.get('/signin')?.[0]), /"Chromium";v="/);

    // The provider is on a different origin. Some SDKs only navigate the popup after window.open() returns.
    const provider = origin.replace('localhost', '127.0.0.1');
    for (const initiallyBlank of [false, true]) {
      await load();
      const opened = await page(`(() => {
        const provider = ${JSON.stringify(provider)};
        const popup = window.open(${initiallyBlank} ? '' : provider + '/chooser', 'signin', 'popup,width=500,height=600');
        if (!popup) return false;
        addEventListener('message', event => {
          if (event.origin === provider && event.source === popup && event.data === 'signed in') window.signedIn = true;
        });
        if (${initiallyBlank}) popup.location = provider + '/chooser';
        return true;
      })()`);
      if (!opened) throw new Error('Sign-in did not get a popup handle');
      const popup = await waitFor('the account chooser', () => {
        const child = tabs.focusedView()?.webContents;
        if (child?.getURL() === `${provider}/chooser` && !child.isLoadingMainFrame()) return child;
      });
      const popupId = tabs.tabIdFor(popup.id);
      if (!popupId || popup.session !== contents.session) throw new Error('Sign-in left its Space');
      await popup.executeJavaScript(`document.querySelector('button').click()`, true);
      await waitFor('the sign-in result', () => page('window.signedIn'));
      await waitFor('the popup to close', () => popup.isDestroyed());
      results[initiallyBlank ? 'blankPopup' : 'directPopup'] = tabs.focusedView()?.webContents === contents
        && !db.listTabs().some((tab) => tab.id === popupId);
    }

    assert.deepEqual(agents, new Set([identity.agent]));
    assert.equal(languages.size, 1);
    assert.equal([...languages][0]?.split(',')[0], identity.language);
    assert.deepEqual(hints.get('/chooser'), hints.get('/signin'));
    assert.deepEqual(hints.get('/callback'), hints.get('/signin'));
    results.browserSession = true;

    // A regular form targeting a new tab must keep its POST and Chromium's implicit noopener.
    await page(`const form = document.querySelector('#login'); form.target = '_blank'; form.requestSubmit()`);
    const submitted = await waitFor('a POST in a separate tab', () => {
      const child = tabs.focusedView()?.webContents;
      if (child && child !== contents && child.getTitle() === 'Signed in') return child;
    });
    results.formPopup = await submitted.executeJavaScript(`window.opener === null && !window.northstar && !window.require`);
    tabs.close(tabs.tabIdFor(submitted.id)!);

    // Saving: send the form with a real click, then answer the sidebar.
    await load();
    await page(`document.querySelector('#user').value = 'ada'; document.querySelector('#pass').value = 'first-secret'; true`);
    await click('#go');
    const save = await prompt('save-password');
    results.saveOffered = save.kind === 'save-password' && save.origin === origin && save.username === 'ada' && !save.update;
    await shell.window.webContents.capturePage().then((image) => writeFile(capturePath('save-password'), image.toPNG()));
    credentialPrompts.respond(save.id, { action: 'save' });
    const saved = await waitFor('the saved password', () => vault.findLogin(origin, 'ada'));
    results.saved = await vault.password(saved.id) === 'first-secret';

    // Filling: the menu under the username field, chosen with the keyboard.
    await load();
    await page(`document.querySelector('#user').focus(); true`);
    await menuShows('the username');
    key('Down');
    key('Enter');
    results.filled = Boolean(await waitFor('filled fields', () => page(`document.querySelector('#user').value === 'ada' && document.querySelector('#pass').value === 'first-secret'`)));
    results.menuClosed = !await page(`Boolean(document.querySelector('havril-autofill'))`);

    // Filling with a click, once the menu has been up for a moment.
    await load();
    await page(`document.querySelector('#user').focus(); true`);
    await menuShows('the username');
    await sleep(500);
    const item = await page(`(() => { const r = document.querySelector('havril-autofill').getBoundingClientRect(); return { x: Math.round(r.left + 40), y: Math.round(r.top + 24) }; })()`);
    contents.sendInputEvent({ type: 'mouseDown', x: item.x, y: item.y, button: 'left', clickCount: 1 });
    contents.sendInputEvent({ type: 'mouseUp', x: item.x, y: item.y, button: 'left', clickCount: 1 });
    results.clickFilled = Boolean(await waitFor('fields filled by a click', () => page(`document.querySelector('#pass').value === 'first-secret'`)));

    // The page changing the menu (here, hiding it to catch a click) closes it.
    await load();
    await page(`document.querySelector('#user').focus(); true`);
    await menuShows('the username');
    await page(`document.querySelector('havril-autofill').style.setProperty('opacity', '0', 'important'); true`);
    results.tamperClosed = Boolean(await waitFor('the tampered menu to close', async () => !await page(`Boolean(document.querySelector('havril-autofill'))`)));

    // A frame from another origin, embedded without permission, never reaches Havril's passkeys.
    await load();
    await page(`document.body.append(Object.assign(document.createElement('iframe'), { src: ${JSON.stringify(origin.replace('localhost', '127.0.0.1'))} + '/' })); true`);
    const embedded = await waitFor('the embedded frame', () => contents.mainFrame.frames.find((frame) => frame.origin.startsWith('http://127.0.0.1') && frame.url !== 'about:blank'));
    await waitFor('the embedded page', () => embedded.executeJavaScript(`document.readyState === 'complete'`));
    const blocked = await embedded.executeJavaScript(`(async () => {
      const platform = await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
      const error = await navigator.credentials.create({ publicKey: {
        rp: { name: 'Embedded' }, user: { id: new Uint8Array([9]), name: 'eve', displayName: 'Eve' },
        challenge: new Uint8Array(32), pubKeyCredParams: [{ type: 'public-key', alg: -7 }]
      } }).then(() => 'created', (error) => error.name);
      return { platform, error };
    })()`, true) as { platform: boolean; error: string };
    results.crossOriginRefused = !blocked.platform && blocked.error === 'NotAllowedError' && !credentialPrompts.current;

    // With filling turned off in Settings, no menu shows; with saving turned off, no offer.
    credentialSettings.update({ autofill: false, offerToSave: false });
    await load();
    await page(`document.querySelector('#user').focus(); true`);
    await sleep(700);
    results.autofillOff = !await page(`Boolean(document.querySelector('havril-autofill'))`);
    await page(`document.querySelector('#user').value = 'grace'; document.querySelector('#pass').value = 'other-secret'; true`);
    await click('#go');
    await sleep(1500);
    results.saveOff = !credentialPrompts.current && !vault.findLogin(origin, 'grace');
    credentialSettings.update({ autofill: true, offerToSave: true });

    // Creating a passkey, on the sign-in page, which has the passkey field used further down.
    await load();
    const createChallenge = Buffer.alloc(32, 7);
    const creating = page(`(async () => {
      const credential = await navigator.credentials.create({ publicKey: {
        rp: { name: 'Havril check' }, user: { id: new Uint8Array([1, 2, 3, 4]), name: 'ada', displayName: 'Ada' },
        challenge: new Uint8Array(32).fill(7), pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { residentKey: 'required', userVerification: 'preferred' }, extensions: { credProps: true }
      } });
      window.__credential = credential;
      return {
        platform: await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(),
        instance: credential instanceof PublicKeyCredential && credential.response instanceof AuthenticatorAttestationResponse,
        extensions: credential.getClientExtensionResults(), json: credential.toJSON(),
        publicKey: btoa(String.fromCharCode(...new Uint8Array(credential.response.getPublicKey())))
      };
    })()`);
    const create = await prompt('create-passkey');
    results.createAsked = create.kind === 'create-passkey' && create.rpId === 'localhost' && create.userName === 'ada';
    await shell.window.webContents.capturePage().then((image) => writeFile(capturePath('create-passkey'), image.toPNG()));
    credentialPrompts.respond(create.id, { action: 'create' });
    const created = await creating;
    const createdData = JSON.parse(b64(created.json.response.clientDataJSON).toString('utf8'));
    results.created = created.platform && created.instance && created.extensions?.credProps?.rk === true && created.json.authenticatorAttachment === 'platform'
      && createdData.type === 'webauthn.create' && createdData.origin === origin && createdData.challenge === createChallenge.toString('base64url')
      && vault.passkeysFor('localhost').some((passkey) => passkey.id === created.json.id);
    const publicKey = Buffer.from(created.publicKey, 'base64');

    // Signing in from Havril's dialog.
    const getChallenge = Buffer.alloc(32, 9);
    const signingIn = page(`(async () => {
      const assertion = await navigator.credentials.get({ publicKey: { challenge: new Uint8Array(32).fill(9), allowCredentials: [{ type: 'public-key', id: window.__credential.rawId }] } });
      return { instance: assertion instanceof PublicKeyCredential && assertion.response instanceof AuthenticatorAssertionResponse, json: assertion.toJSON() };
    })()`);
    const use = await prompt('use-passkey');
    results.signInAsked = use.kind === 'use-passkey' && use.accounts.length === 1 && use.accounts[0].userName === 'ada';
    await shell.window.webContents.capturePage().then((image) => writeFile(capturePath('use-passkey'), image.toPNG()));
    credentialPrompts.respond(use.id, { action: 'use', credentialId: created.json.id });
    const signedIn = await signingIn;
    results.signedIn = signedIn.instance && checkAssertion(signedIn.json, publicKey, origin, getChallenge) && b64(signedIn.json.response.userHandle).equals(Buffer.from([1, 2, 3, 4]));

    // Signing in from the page's own username field, which waits for a passkey (conditional mediation).
    const conditionalChallenge = Buffer.alloc(32, 5);
    const conditional = page(`navigator.credentials.get({ mediation: 'conditional', publicKey: { challenge: new Uint8Array(32).fill(5) } }).then((assertion) => assertion.toJSON())`);
    await sleep(200);
    await page(`document.querySelector('#passkey-user').focus(); true`);
    await menuShows('the passkey field');
    key('Down');
    key('Enter');
    results.conditional = checkAssertion(await Promise.race([conditional, sleep(5000).then(() => { throw new Error('Timed out waiting for the passkey from the username field'); })]), publicKey, origin, conditionalChallenge);

    // The panel lists both.
    const listed = await shell.window.webContents.executeJavaScript(`window.northstar.listCredentials()`);
    results.listed = listed.logins.some((login: { origin: string }) => login.origin === origin) && listed.passkeys.some((passkey: { rpId: string }) => passkey.rpId === 'localhost');
    await shell.window.webContents.executeJavaScript(`document.querySelector('.sidebar-footer button[title="Passwords"]')?.click(); true`);
    await sleep(300);
    await shell.window.webContents.capturePage().then((image) => writeFile(capturePath('passwords'), image.toPNG()));
    await shell.window.webContents.executeJavaScript(`document.querySelector('.sidebar-footer button[title="Passwords"]')?.click(); true`);
  } finally {
    credentialSettings.update(DEFAULT_CREDENTIAL_SETTINGS);
    for (const login of vault.listLogins()) if (login.origin === origin) vault.deleteLogin(login.id);
    for (const passkey of vault.passkeysFor('localhost')) vault.deletePasskey(passkey.id);
    credentialPrompts.cancel();
    server.close();
    await contents.loadURL(NEW_TAB_URL).catch(() => undefined);
  }
  console.log('Credentials diagnostics', results);
  if (Object.values(results).some((value) => !value)) throw new Error('Credentials runtime check failed');
}


const standInBrowser = (id: string, name: string) => ({ id, name, folder: name, keychainService: `${name} Safe Storage`, keychainAccount: name });
const STAND_IN_PROFILES: ChromiumProfile[] = [
  { id: 'arc:Default', browser: standInBrowser('arc', 'Arc'), name: 'Personal', files: [] },
  { id: 'arc:Profile 1', browser: standInBrowser('arc', 'Arc'), name: 'Work', files: [] },
  { id: 'chrome:Default', browser: standInBrowser('chrome', 'Google Chrome'), name: 'Person 1', files: [] }
];

/**
 * For the whole capture run, Havril sees stand-in browser profiles and can't import from any browser. The run's window is
 * a real one that anyone can click, so the real profiles and keychain must stay out of reach even after a check fails.
 */
export function isolateBrowserImports({ credentials, credentialSettings }: Services) {
  credentials.profiles = async () => STAND_IN_PROFILES;
  credentials.importProfile = async () => { throw new Error('The capture run never imports from browsers'); };
  credentialSettings.lastImport = undefined;
}

/**
 * The Settings pop-up and the offer to import from other browsers. Stand-in browser profiles keep the run away from the
 * real ones on this Mac: nothing here reads a browser's data or keychain.
 */
export async function runSettingsChecks({ shell, tabs, credentials, credentialSettings, browserImports, publishState }: Services, capturePath: (suffix: string) => string) {
  if (!(await credentials.profiles()).every((profile) => profile.files.length === 0)) throw new Error('The capture run must not see real browser profiles');
  const shellPage = (script: string) => shell.window.webContents.executeJavaScript(script, true);
  const settingsOpen = () => shellPage(`Boolean(document.querySelector('.settings-dialog[open]'))`);
  const results: Record<string, boolean> = {};
  try {
    // The offer, once, in the sidebar.
    credentialSettings.update({ importOffered: false, autoImport: false, importFrom: [] });
    await browserImports.atLaunch();
    results.offered = Boolean(await waitFor('the import offer', () => shellPage(`document.querySelector('[aria-label="Import passwords"]')?.textContent.includes('Arc and Google Chrome') ?? false`)));
    await shell.window.webContents.capturePage().then((image) => writeFile(capturePath('import-offer'), image.toPNG()));
    // "Choose…" opens Settings, where nothing is chosen yet.
    await shellPage(`[...document.querySelectorAll('[aria-label="Import passwords"] button')].find((button) => button.textContent === 'Choose…').click(); true`);
    results.chooseOpensSettings = Boolean(await waitFor('Settings from the offer, over hidden pages', async () => await settingsOpen() && tabs.overlayOpen))
      && credentialSettings.get().importOffered && !browserImports.offer;
    results.sourcesListed = Boolean(await waitFor('the browser profiles', () => shellPage(`document.querySelectorAll('.settings-sources input[type=checkbox]').length === 3`)));
    await shellPage(`document.querySelector('[aria-label="Close settings"]').click(); true`);
    results.closed = Boolean(await waitFor('Settings to close, showing pages again', async () => !await settingsOpen() && !tabs.overlayOpen));

    // ⌘, from the page.
    const page = tabs.focusedView()!.webContents;
    page.focus();
    page.sendInputEvent({ type: 'keyDown', keyCode: ',', modifiers: ['meta'] });
    page.sendInputEvent({ type: 'keyUp', keyCode: ',', modifiers: ['meta'] });
    results.shortcut = Boolean(await waitFor('Settings from ⌘,', settingsOpen));
    // Switches and checkboxes save as they change.
    await waitFor('the password settings', () => shellPage(`document.querySelectorAll('.settings-sources input[type=checkbox]').length === 3`));
    await shellPage(`[...document.querySelectorAll('.settings-toggle')].find((toggle) => toggle.textContent.includes('Offer to save')).querySelector('input').click(); true`);
    await shellPage(`document.querySelectorAll('.settings-sources input[type=checkbox]')[1].click(); true`);
    results.saved = Boolean(await waitFor('the changed settings', () => !credentialSettings.get().offerToSave && credentialSettings.get().importFrom.join() === 'arc:Profile 1'));
    await sleep(200);
    await shell.window.webContents.capturePage().then((image) => writeFile(capturePath('settings'), image.toPNG()));
    shell.window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    shell.window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Escape' });
    results.escapeCloses = Boolean(await waitFor('Escape to close Settings', async () => !await settingsOpen() && !tabs.overlayOpen));

    // The gear at the bottom of the sidebar.
    await shellPage(`document.querySelector('.sidebar-footer button[title="Settings"]').click(); true`);
    results.gear = Boolean(await waitFor('Settings from the gear', settingsOpen));
    await shellPage(`document.querySelector('[aria-label="Close settings"]').click(); true`);
    await waitFor('Settings to close', async () => !await settingsOpen());
  } finally {
    browserImports.offer = undefined;
    credentialSettings.lastImport = undefined;
    if (await settingsOpen().catch(() => false)) await shellPage(`document.querySelector('[aria-label="Close settings"]').click(); true`).catch(() => undefined);
    credentialSettings.update(DEFAULT_CREDENTIAL_SETTINGS);
    publishState();
  }
  console.log('Settings diagnostics', results);
  if (Object.values(results).some((value) => !value)) throw new Error('Settings runtime check failed');
}
