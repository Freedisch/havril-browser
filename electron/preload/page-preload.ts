// Runs in every frame of every web page, in a world of its own the page's scripts can't reach. Sandboxed preloads can
// only load Electron's own modules, so everything this file needs is in it.
import { contextBridge, ipcRenderer } from 'electron';
import type { MediaType } from '../../shared/types';

// Let Chromium decide if the click opens a window. A normal navigation or a cancelled click stays with the site.
window.addEventListener('click', event => {
  if (!event.isTrusted || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  const link = event.composedPath().find(node => node instanceof HTMLAnchorElement || node instanceof HTMLAreaElement);
  if (link && link.hasAttribute('href') && !link.hasAttribute('download')) ipcRenderer.send('browser:link-click', link.href);
}, true);

// ---- Mini-player ------------------------------------------------------------------------------------------------------

if (process.isMainFrame) {
  document.addEventListener('enterpictureinpicture', () => {
    ipcRenderer.send('browser:picture-in-picture-state', true);
  }, true);

  document.addEventListener('leavepictureinpicture', () => {
    ipcRenderer.send('browser:picture-in-picture-state', false);
  }, true);

  window.addEventListener('pagehide', () => {
    ipcRenderer.send('browser:picture-in-picture-state', false);
  });
}

// ---- The start page ---------------------------------------------------------------------------------------------------

if (location.protocol === 'data:' && process.isMainFrame) {
  document.addEventListener('submit', event => {
    if (!(event.target instanceof HTMLFormElement) || event.target.id !== 'havril-start') return;
    const input = event.target.elements.namedItem('q');
    if (!(input instanceof HTMLInputElement)) return;
    event.preventDefault();
    ipcRenderer.send('browser:start-page-submit', input.value);
  });
}

// ---- Swiping back and forward -----------------------------------------------------------------------------------------

/** Whether something under the pointer scrolls sideways in this direction, or the page asked to keep such swipes. */
function usesSwipe(path: EventTarget[], direction: number) {
  const root = document.documentElement;
  const rootStyle = getComputedStyle(root);
  // The body's overflow applies to the whole page unless the root element sets its own.
  const bodyIsPage = rootStyle.overflowX === 'visible';
  const hasRoom = (element: Element, style: CSSStyleDeclaration) => {
    const range = element.scrollWidth - element.clientWidth;
    const fromLeft = element.scrollLeft + (style.direction === 'rtl' ? range : 0);
    return direction < 0 ? fromLeft > 1 : range - fromLeft > 1;
  };
  for (const element of path) {
    if (!(element instanceof Element) || element === root || (element === document.body && bodyIsPage)) continue;
    const style = getComputedStyle(element);
    if (!['auto', 'scroll', 'hidden'].includes(style.overflowX)) continue;
    if (style.overscrollBehaviorX !== 'auto' || (style.overflowX !== 'hidden' && hasRoom(element, style))) return true;
  }
  // Zoomed in with a pinch, the fingers move around the page.
  if ((window.visualViewport?.scale ?? 1) > 1.01) return true;
  const bodyStyle = document.body && getComputedStyle(document.body);
  if (rootStyle.overscrollBehaviorX !== 'auto' || (bodyStyle && bodyStyle.overscrollBehaviorX !== 'auto')) return true;
  const overflow = bodyIsPage && bodyStyle ? bodyStyle.overflowX : rootStyle.overflowX;
  return overflow !== 'hidden' && overflow !== 'clip' && hasRoom(document.scrollingElement ?? root, rootStyle);
}

{
  // Wheel events closer together than this are one movement of the fingers. Once the page uses it, all of it is the page's.
  const PAUSE = 120;
  let last = -Infinity;
  let used = false;
  let checked = 0;
  let sent: number | undefined;
  window.addEventListener('wheel', (event) => {
    if (!event.isTrusted) return;
    if (event.timeStamp - last > PAUSE) { used = false; checked = 0; }
    last = event.timeStamp;
    // Pinching arrives as Control, and Shift turns a mouse wheel sideways.
    if (event.ctrlKey || event.shiftKey) used = true;
    const direction = Math.sign(event.deltaX);
    if (!used && direction && direction !== checked) {
      checked = direction;
      used = usesSwipe(event.composedPath(), direction);
    }
    if (used) return;
    // Wait for the page's own listeners, which may handle the movement themselves, as maps do.
    setTimeout(() => {
      if (event.defaultPrevented) used = true;
      if (used) return;
      ipcRenderer.send('browser:page-swipe', event.deltaX, event.deltaY, sent === undefined ? undefined : event.timeStamp - sent);
      sent = event.timeStamp;
    });
  }, { capture: true, passive: true });
}

// ---- Camera and microphone ------------------------------------------------------------------------------------------

// Electron's boolean permission check reports "denied" even when the page hasn't asked yet. Some meeting sites
// check that state before attempting getUserMedia. Only adjust what the page sees. Chromium and the browser
// process still decide whether the page can access devices, labels or streams.
function installMediaPermissionState(subscribe: (update: (types: MediaType[], allowed: boolean) => void) => void) {
  const policy = (document as Document & { featurePolicy?: { allowsFeature(name: string): boolean } }).featurePolicy;
  if (!policy || !navigator.permissions) return;
  const states: Record<MediaType, PermissionState> = { audio: 'prompt', video: 'prompt' };
  const watching = new Map<WeakRef<PermissionStatus>, MediaType>();
  const cleanup = new FinalizationRegistry<WeakRef<PermissionStatus>>(ref => watching.delete(ref));
  subscribe((types, allowed) => {
    const state = allowed ? 'granted' : 'denied';
    const changed = types.filter(type => states[type] !== state);
    for (const type of changed) states[type] = state;
    for (const [ref, device] of watching) {
      if (changed.includes(device)) ref.deref()?.dispatchEvent(new Event('change'));
    }
  });
  const query = Permissions.prototype.query;
  Permissions.prototype.query = async function (descriptor) {
    const status = await query.call(this, descriptor);
    // Chromium names these PermissionStatus objects after the capture type.
    const type = status.name === 'audio_capture' ? 'audio' : status.name === 'video_capture' ? 'video' : undefined;
    if (!type || status.state === 'granted' || !policy.allowsFeature(type === 'audio' ? 'microphone' : 'camera')) return status;
    const ref = new WeakRef(status);
    watching.set(ref, type);
    cleanup.register(status, ref);
    Object.defineProperty(status, 'state', { configurable: true, get: () => states[type] });
    return status;
  };
}

if (process.isMainFrame && window.isSecureContext && /^https?:$/.test(location.protocol)) {
  const subscribe = (update: (types: MediaType[], allowed: boolean) => void) => {
    ipcRenderer.on('browser:media-permission', (_event, types: MediaType[], allowed: boolean) => update(types, allowed));
  };
  try {
    contextBridge.executeInMainWorld({ func: installMediaPermissionState, args: [subscribe] });
  } catch (error) {
    console.error('Havril could not initialize camera and microphone permission status', error);
  }
}

// ---- Passkeys ---------------------------------------------------------------------------------------------------------

/** How the page's WebAuthn calls reach Havril's authenticator (electron/features/credentials/passkeys.ts). */
interface PasskeyBridge {
  available(): Promise<boolean>;
  create(token: string, request: unknown): Promise<unknown>;
  get(token: string, request: unknown, conditional: boolean): Promise<unknown>;
  abort(token: string): void;
}

/**
 * Replaces `navigator.credentials.create()` and `.get()` for passkeys with Havril's authenticator, before the page's
 * own scripts run. Electron copies this function's source into the page's world, so it must not use anything from
 * outside it. Binary values cross to Havril as base64url text and come back as ArrayBuffers built here.
 */
function installPasskeys(bridge: PasskeyBridge) {
  const container = window.CredentialsContainer?.prototype;
  const PublicKey = window.PublicKeyCredential;
  if (!container || typeof PublicKey !== 'function') return;
  const nativeCreate = container.create;
  const nativeGet = container.get;
  const apply = Reflect.apply;
  const toBase64 = window.btoa.bind(window);
  const fromBase64 = window.atob.bind(window);
  const setPrototype = Object.setPrototypeOf;

  const encode = (value: unknown) => {
    let bytes: Uint8Array;
    if (ArrayBuffer.isView(value)) bytes = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    else if (Object.prototype.toString.call(value) === '[object ArrayBuffer]') bytes = new Uint8Array(value as ArrayBuffer);
    else throw new TypeError('Expected an ArrayBuffer or a view of one');
    let binary = '';
    for (let index = 0; index < bytes.length; index += 1) binary += String.fromCharCode(bytes[index]);
    return toBase64(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const decode = (text: string) => {
    const binary = fromBase64(text.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
    return bytes.buffer;
  };
  const descriptors = (list: Iterable<PublicKeyCredentialDescriptor> | undefined) =>
    Array.from(list ?? [], (descriptor) => ({ type: String(descriptor.type), id: encode(descriptor.id) }));
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  const abortReason = (signal: AbortSignal) => signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');

  const serializeCreate = (options: PublicKeyCredentialCreationOptions) => ({
    rp: { id: options.rp?.id, name: options.rp?.name },
    user: { id: encode(options.user.id), name: options.user.name, displayName: options.user.displayName },
    challenge: encode(options.challenge),
    pubKeyCredParams: Array.from(options.pubKeyCredParams ?? [], (param) => ({ type: String(param.type), alg: Number(param.alg) })),
    excludeCredentials: descriptors(options.excludeCredentials),
    authenticatorSelection: options.authenticatorSelection && {
      authenticatorAttachment: options.authenticatorSelection.authenticatorAttachment,
      userVerification: options.authenticatorSelection.userVerification
    },
    extensions: { credProps: options.extensions?.credProps === true },
    hints: Array.from((options as { hints?: string[] }).hints ?? [], String)
  });
  const serializeGet = (options: PublicKeyCredentialRequestOptions) => ({
    rpId: options.rpId,
    challenge: encode(options.challenge),
    allowCredentials: descriptors(options.allowCredentials),
    userVerification: options.userVerification,
    hints: Array.from((options as { hints?: string[] }).hints ?? [], String)
  });

  type Reply = { kind: 'native' } | { kind: 'error'; name: string; message: string } | { kind: 'created' | 'asserted'; credential: Record<string, any> };

  const credential = (id: string, response: object, extensions: object, json: object) => {
    const result = {
      id, rawId: decode(id), type: 'public-key', authenticatorAttachment: 'platform', response,
      getClientExtensionResults: () => clone(extensions),
      toJSON: () => clone(json)
    };
    // Pages and libraries check `instanceof PublicKeyCredential`.
    setPrototype(result, PublicKey.prototype);
    return result;
  };
  const created = (c: Record<string, any>) => {
    const response = {
      clientDataJSON: decode(c.clientDataJSON),
      attestationObject: decode(c.attestationObject),
      getAuthenticatorData: () => decode(c.authenticatorData),
      getPublicKey: () => decode(c.publicKey),
      getPublicKeyAlgorithm: () => c.publicKeyAlgorithm,
      getTransports: () => Array.from(c.transports as string[])
    };
    setPrototype(response, AuthenticatorAttestationResponse.prototype);
    return credential(c.id, response, c.extensions, {
      id: c.id, rawId: c.id, type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: c.extensions,
      response: {
        clientDataJSON: c.clientDataJSON, attestationObject: c.attestationObject, authenticatorData: c.authenticatorData,
        publicKey: c.publicKey, publicKeyAlgorithm: c.publicKeyAlgorithm, transports: c.transports
      }
    });
  };
  const asserted = (c: Record<string, any>) => {
    const response = {
      clientDataJSON: decode(c.clientDataJSON),
      authenticatorData: decode(c.authenticatorData),
      signature: decode(c.signature),
      userHandle: c.userHandle ? decode(c.userHandle) : null
    };
    setPrototype(response, AuthenticatorAssertionResponse.prototype);
    return credential(c.id, response, {}, {
      id: c.id, rawId: c.id, type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {},
      response: { clientDataJSON: c.clientDataJSON, authenticatorData: c.authenticatorData, signature: c.signature, userHandle: c.userHandle || undefined }
    });
  };

  let counter = 0;
  const run = async (kind: 'create' | 'get', options: CredentialCreationOptions | CredentialRequestOptions, native: () => Promise<Credential | null>) => {
    const signal = options.signal;
    if (signal?.aborted) throw abortReason(signal);
    let request: object;
    try {
      request = kind === 'create' ? serializeCreate(options.publicKey as PublicKeyCredentialCreationOptions) : serializeGet(options.publicKey as PublicKeyCredentialRequestOptions);
    } catch {
      // Let the browser report malformed options the way it always does.
      return native();
    }
    const token = `${Date.now().toString(36)}-${(counter += 1).toString(36)}-${Math.random().toString(36).slice(2)}`;
    const onAbort = () => bridge.abort(token);
    signal?.addEventListener('abort', onAbort, { once: true });
    let reply: Reply;
    try {
      reply = await (kind === 'create' ? bridge.create(token, request) : bridge.get(token, request, (options as CredentialRequestOptions).mediation === 'conditional')) as Reply;
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
    if (signal?.aborted) throw abortReason(signal);
    if (!reply || reply.kind === 'native') return native();
    if (reply.kind === 'error') throw new DOMException(reply.message, reply.name);
    return reply.kind === 'created' ? created(reply.credential) : asserted(reply.credential);
  };

  const define = (target: object, name: string, value: unknown) =>
    Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: true });
  define(container, 'create', function create(this: CredentialsContainer, options?: CredentialCreationOptions) {
    if (!options || typeof options !== 'object' || !options.publicKey) return apply(nativeCreate, this, [options]);
    return run('create', options, () => apply(nativeCreate, this, [options]));
  });
  define(container, 'get', function get(this: CredentialsContainer, options?: CredentialRequestOptions) {
    if (!options || typeof options !== 'object' || !options.publicKey) return apply(nativeGet, this, [options]);
    return run('get', options, () => apply(nativeGet, this, [options]));
  });
  define(PublicKey, 'isUserVerifyingPlatformAuthenticatorAvailable', function isUserVerifyingPlatformAuthenticatorAvailable() {
    return bridge.available();
  });
  define(PublicKey, 'isConditionalMediationAvailable', function isConditionalMediationAvailable() {
    return Promise.resolve(true);
  });
  const nativeCapabilities = (PublicKey as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> }).getClientCapabilities;
  if (typeof nativeCapabilities === 'function') {
    define(PublicKey, 'getClientCapabilities', async function getClientCapabilities() {
      const capabilities = await apply(nativeCapabilities, PublicKey, []).catch(() => ({}));
      const verifying = await bridge.available();
      return { ...capabilities, conditionalGet: true, passkeyPlatformAuthenticator: true, userVerifyingPlatformAuthenticator: verifying };
    });
  }
}

const secureContext = location.protocol === 'https:' || (location.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname));
if (secureContext) {
  const bridge: PasskeyBridge = {
    available: () => ipcRenderer.invoke('passkey:available'),
    create: (token, request) => ipcRenderer.invoke('passkey:create', token, request),
    get: (token, request, conditional) => ipcRenderer.invoke('passkey:get', token, request, conditional),
    abort: (token) => ipcRenderer.send('passkey:abort', token)
  };
  try {
    contextBridge.executeInMainWorld({ func: installPasskeys, args: [bridge] });
  } catch (error) {
    console.error('Havril passkeys are unavailable on this page', error);
  }
}

// ---- Passwords --------------------------------------------------------------------------------------------------------

if (location.protocol === 'https:' || location.protocol === 'http:') setUpPasswords();

interface Suggestions {
  logins: Array<{ id: string; username: string; site: string; exact: boolean }>;
  passkeys: Array<{ credentialId: string; userName: string; displayName?: string }>;
}
type MenuItem = { kind: 'login'; id: string; title: string; detail: string } | { kind: 'passkey'; id: string; title: string; detail: string };

/** Fills saved passwords from a menu under sign-in fields, and offers to save passwords after a sign-in form is sent. */
function setUpPasswords() {
  const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
  const TEXT_TYPES = new Set(['text', 'email', 'tel']);
  const NOT_USERNAME = /search|captcha|otp|one.?time|verification|code|coupon|promo|query|zip|postal|card|cvc|amount/i;

  const tokens = (input: HTMLInputElement) => (input.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/);
  const visible = (element: Element) => element.isConnected && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';
  const isPassword = (element: unknown): element is HTMLInputElement => element instanceof HTMLInputElement && element.type === 'password';
  const wantsNewPassword = (input: HTMLInputElement) => tokens(input).includes('new-password');
  const looksLikeUsername = (input: HTMLInputElement) => {
    if (!TEXT_TYPES.has(input.type)) return false;
    const hints = tokens(input);
    if (hints.includes('username') || hints.includes('email') || hints.includes('webauthn')) return true;
    if (hints.includes('one-time-code') || NOT_USERNAME.test(`${input.name} ${input.id}`)) return false;
    return true;
  };
  const inputsOf = (scope: ParentNode) => Array.from(scope.querySelectorAll('input'));
  const scopeOf = (input: HTMLInputElement): ParentNode => input.form ?? document;

  /** The username field that goes with a password field: the nearest one before it, preferring marked ones. */
  const usernameFor = (password: HTMLInputElement) => {
    const inputs = inputsOf(scopeOf(password));
    const before = inputs.slice(0, inputs.indexOf(password))
      .filter((input) => looksLikeUsername(input) && (visible(input) || tokens(input).includes('username')))
      .reverse();
    return before.find((input) => tokens(input).includes('username')) ?? before.find((input) => input.type === 'email' || tokens(input).includes('email')) ?? before[0];
  };
  const passwordAfter = (username: HTMLInputElement) => {
    const inputs = inputsOf(scopeOf(username));
    return inputs.slice(inputs.indexOf(username) + 1).find((input) => isPassword(input) && visible(input) && !wantsNewPassword(input));
  };

  /** What a field is for, if it is part of signing in. */
  const fieldsFor = (target: unknown): { username?: HTMLInputElement; password?: HTMLInputElement; passkeys: boolean } | undefined => {
    if (!(target instanceof HTMLInputElement) || target.disabled || target.readOnly) return undefined;
    if (isPassword(target)) return wantsNewPassword(target) ? undefined : { password: target, username: usernameFor(target), passkeys: false };
    if (!looksLikeUsername(target)) return undefined;
    const passkeys = tokens(target).includes('webauthn');
    const password = passwordAfter(target);
    if (password && usernameFor(password) === target) return { username: target, password, passkeys };
    return tokens(target).includes('username') || passkeys ? { username: target, passkeys } : undefined;
  };

  const fill = (input: HTMLInputElement, value: string) => {
    valueSetter.call(input, value);
    input.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertReplacementText', data: value }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };

  // ---- The menu --------------------------------------------------------------------------------------------------

  const STYLE = `
    :host { all: initial; }
    .menu { box-sizing: border-box; min-width: 240px; max-width: 360px; max-height: 300px; overflow: auto; padding: 4px;
      font: 13px/1.3 -apple-system, system-ui, sans-serif; color: #18181b; background: #fff; border: 2px solid #18181b; border-radius: 2px;
      box-shadow: 0 8px 24px rgb(0 0 0 / .18); -webkit-user-select: none; user-select: none; }
    button { all: unset; box-sizing: border-box; display: flex; align-items: center; gap: 10px; width: 100%; min-height: 40px; padding: 5px 8px; cursor: default; }
    button[aria-selected=true] { color: #fff; background: #18181b; }
    .glyph { flex: none; width: 18px; height: 18px; }
    .text { display: grid; min-width: 0; }
    .text b, .text small { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
    .text b { font-weight: 600; }
    .text small { opacity: .62; font-size: 11.5px; }
    .footer { min-height: 30px; margin-top: 4px; border-top: 1px solid rgb(0 0 0 / .12); font-size: 12px; opacity: .8; }
    @media (prefers-color-scheme: dark) {
      .menu { color: #f4f4f5; background: #232326; border-color: #f4f4f5; }
      button[aria-selected=true] { color: #18181b; background: #f4f4f5; }
      .footer { border-color: rgb(255 255 255 / .14); }
    }`;
  // A key drawn on the same 9 × 9 grid as Havril's own icons.
  const KEY = '...###... ..#...#.. ..#...#.. ...###... ....#.... ....##... ....#.... ....##... .........';

  let menu: {
    host: HTMLElement; field: HTMLInputElement; buttons: HTMLButtonElement[]; items: MenuItem[]; active: number; shown: number; guard: MutationObserver;
  } | undefined;
  let requested = 0;

  const glyph = () => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 9 9');
    svg.setAttribute('class', 'glyph');
    svg.setAttribute('fill', 'currentColor');
    KEY.split(' ').forEach((row, y) => [...row].forEach((cell, x) => {
      if (cell !== '#') return;
      const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
      for (const [name, value] of [['x', x], ['y', y], ['width', 1], ['height', 1]]) rect.setAttribute(String(name), String(value));
      svg.append(rect);
    }));
    return svg;
  };

  const closeMenu = () => {
    menu?.guard.disconnect();
    menu?.host.remove();
    menu = undefined;
  };

  /**
   * Whether a click on the menu is one the user meant. The page shares the menu's DOM, so it could hide the menu or slide
   * it under the pointer to catch a click: the menu must still be the one Havril showed, on top, untouched, and up for a moment.
   */
  const clickable = (event: MouseEvent) => {
    if (!event.isTrusted || !menu || performance.now() - menu.shown < 400) return false;
    const { host } = menu;
    return host.isConnected && host.matches(':popover-open') && document.elementFromPoint(event.clientX, event.clientY) === host;
  };

  const place = () => {
    if (!menu) return;
    if (!visible(menu.field)) { closeMenu(); return; }
    const box = menu.field.getBoundingClientRect();
    const width = Math.min(Math.max(box.width, 240), 360, innerWidth - 16);
    const left = Math.max(8, Math.min(box.left, innerWidth - width - 8));
    const below = box.bottom + 4;
    const style = menu.host.style;
    style.setProperty('left', `${left}px`, 'important');
    style.setProperty('width', `${width}px`, 'important');
    style.setProperty('top', `${below + 120 > innerHeight && box.top > 140 ? Math.max(8, box.top - 4 - Math.min(300, menu.buttons.length * 42 + 42)) : below}px`, 'important');
    menu.guard.takeRecords();
  };

  const highlight = (index: number) => {
    if (!menu) return;
    menu.active = index;
    menu.buttons.forEach((button, position) => button.setAttribute('aria-selected', String(position === index)));
  };

  const choose = async (item: MenuItem | 'manage') => {
    const field = menu?.field;
    closeMenu();
    if (item === 'manage') { ipcRenderer.send('vault:manage'); return; }
    if (!field) return;
    if (item.kind === 'passkey') { await ipcRenderer.invoke('passkey:choose', item.id); return; }
    const login = await ipcRenderer.invoke('vault:fill', item.id) as { username: string; password: string } | undefined;
    const fields = fieldsFor(field);
    if (!login || !fields) return;
    if (fields.username) fill(fields.username, login.username);
    if (fields.password) fill(fields.password, login.password);
  };

  const openMenu = async (field: HTMLInputElement) => {
    const fields = fieldsFor(field);
    if (!fields) { closeMenu(); return; }
    const request = (requested += 1);
    const suggestions = await ipcRenderer.invoke('vault:suggestions') as Suggestions;
    if (request !== requested || document.activeElement !== field) return;
    const typed = field.type === 'password' ? '' : field.value.trim().toLowerCase();
    const items: MenuItem[] = [
      ...(fields.passkeys ? suggestions.passkeys.map((passkey) => ({ kind: 'passkey' as const, id: passkey.credentialId, title: passkey.userName || passkey.displayName || 'Passkey', detail: 'Passkey' })) : []),
      ...suggestions.logins.map((login) => ({ kind: 'login' as const, id: login.id, title: login.username || '(no username)', detail: login.site }))
    ].filter((item) => !typed || item.title.toLowerCase().startsWith(typed));
    closeMenu();
    if (!items.length) return;

    const host = document.createElement('havril-autofill');
    host.setAttribute('popover', 'manual');
    // `all` first: no page style may make the menu transparent, filtered, moved or click-through.
    for (const [name, value] of Object.entries({ all: 'initial', position: 'fixed', inset: 'auto', display: 'block', 'z-index': '2147483647' })) {
      host.style.setProperty(name, value, 'important');
    }
    const root = host.attachShadow({ mode: 'closed' });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(STYLE);
    root.adoptedStyleSheets = [sheet];
    const list = document.createElement('div');
    list.className = 'menu';
    list.setAttribute('role', 'listbox');
    // Keep focus in the field while the menu is used.
    list.addEventListener('mousedown', (event) => event.preventDefault());
    const buttons = items.map((item, index) => {
      const button = document.createElement('button');
      button.setAttribute('role', 'option');
      const text = document.createElement('span');
      text.className = 'text';
      const title = document.createElement('b');
      title.textContent = item.title;
      const detail = document.createElement('small');
      detail.textContent = item.detail;
      text.append(title, detail);
      button.append(glyph(), text);
      button.addEventListener('mouseenter', () => highlight(index));
      button.addEventListener('click', (event) => { if (clickable(event)) void choose(item); });
      return button;
    });
    const manage = document.createElement('button');
    manage.className = 'footer';
    manage.textContent = 'Manage passwords in Havril…';
    manage.addEventListener('click', (event) => { if (clickable(event)) void choose('manage'); });
    list.append(...buttons, manage);
    root.append(list);
    document.documentElement.append(host);
    // Any change the page makes to the menu closes it.
    const guard = new MutationObserver(closeMenu);
    menu = { host, field, buttons, items, active: -1, shown: performance.now(), guard };
    place();
    try {
      host.showPopover();
    } catch {
      closeMenu();
      return;
    }
    guard.observe(host, { attributes: true });
  };

  addEventListener('focusin', (event) => {
    if (event.target instanceof HTMLInputElement && event.target !== menu?.field) void openMenu(event.target);
  }, true);
  addEventListener('focusout', (event) => {
    if (event.target === menu?.field) setTimeout(() => { if (menu && document.activeElement !== menu.field) closeMenu(); }, 150);
  }, true);
  addEventListener('mousedown', (event) => {
    if (event.isTrusted && event.target instanceof HTMLInputElement && event.target === document.activeElement && !menu) void openMenu(event.target);
  }, true);
  addEventListener('input', (event) => {
    if (event.isTrusted && event.target instanceof HTMLInputElement && event.target === menu?.field && !isPassword(event.target)) void openMenu(event.target);
  }, true);
  addEventListener('scroll', () => requestAnimationFrame(place), true);
  addEventListener('resize', () => requestAnimationFrame(place));
  addEventListener('keydown', (event) => {
    if (!menu || event.target !== menu.field || !event.isTrusted) return;
    const count = menu.items.length;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      highlight(event.key === 'ArrowDown' ? (menu.active + 1) % count : (menu.active - 1 + count) % count);
    } else if (event.key === 'Enter' && menu.active >= 0) {
      event.preventDefault();
      event.stopImmediatePropagation();
      void choose(menu.items[menu.active]);
    } else if (event.key === 'Escape') {
      closeMenu();
    }
  }, true);

  // ---- Offering to save --------------------------------------------------------------------------------------------

  /** A sent sign-in form, watched until it goes away (signed in) or stays for a while (probably a wrong password). */
  let sent: { username: string; password: string; field: HTMLInputElement; timer: number } | undefined;
  const offer = () => {
    if (!sent) return;
    clearInterval(sent.timer);
    ipcRenderer.send('vault:submitted', sent.username, sent.password);
    sent = undefined;
  };

  const noteSubmission = (scope: ParentNode) => {
    const inputs = inputsOf(scope);
    const passwords = inputs.filter((input) => isPassword(input) && input.value && visible(input));
    if (!passwords.length) {
      // The first step of a sign-in that asks for the username on its own.
      const username = inputs.find((input) => input.value && visible(input) && looksLikeUsername(input)
        && (input.type === 'email' || tokens(input).some((hint) => ['username', 'email', 'webauthn'].includes(hint))));
      if (username) ipcRenderer.send('vault:username', username.value);
      return;
    }
    // A new password field wins; with current, new and confirm fields, the new one; a matching pair is new and confirm.
    const chosen = passwords.find(wantsNewPassword)
      ?? (passwords.length >= 3 ? passwords[1] : passwords.length === 2 && passwords[0].value !== passwords[1].value ? passwords[1] : passwords[0]);
    const username = usernameFor(passwords[0])?.value.trim() ?? '';
    if (sent) clearInterval(sent.timer);
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (!sent) return;
      if (!visible(sent.field)) offer();
      else if (Date.now() - started > 10_000) { clearInterval(sent.timer); sent = undefined; }
    }, 500);
    sent = { username, password: chosen.value, field: chosen, timer };
  };

  addEventListener('submit', (event) => {
    if (event.target instanceof HTMLFormElement) noteSubmission(event.target);
  }, true);
  addEventListener('click', (event) => {
    if (!event.isTrusted || !(event.target instanceof Element)) return;
    const button = event.target.closest('button, input[type=submit], input[type=button], [role=button]');
    if (!button || button.closest('havril-autofill')) return;
    noteSubmission((button as HTMLButtonElement).form ?? document);
  }, true);
  addEventListener('keydown', (event) => {
    // Choosing from the menu with Enter stops the event before it gets here.
    if (event.isTrusted && event.key === 'Enter' && event.target instanceof HTMLInputElement) noteSubmission(scopeOf(event.target));
  }, true);
  // Leaving the page right after sending the form usually means the sign-in worked.
  addEventListener('pagehide', offer);
}
