// Saved passwords and passkeys: what the renderers see of them, and the rules for which sites may use which. Secrets
// (passwords and private keys) never appear in these types; they stay in the main process.

/** A saved password, without the password. */
export interface SavedLogin {
  id: string;
  /** Where it was saved, such as `https://github.com`. */
  origin: string;
  username: string;
  title?: string;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
  /** `saved` when Havril saved it from a page, otherwise where it was imported from. */
  source: string;
}

/** A passkey Havril holds, without its private key. */
export interface SavedPasskey {
  /** The credential ID, base64url. */
  id: string;
  rpId: string;
  rpName?: string;
  userName: string;
  userDisplayName?: string;
  createdAt: number;
  lastUsedAt?: number;
  source: string;
}

export interface CredentialList {
  logins: SavedLogin[];
  passkeys: SavedPasskey[];
  /** Origins the user asked Havril never to offer saving for. */
  neverSave: string[];
  /** Whether revealing a password or using a passkey asks for Touch ID. */
  touchId: boolean;
}

export interface PasskeyAccount { credentialId: string; userName: string; displayName?: string }

/** A question about credentials, shown in the sidebar. One shows at a time. */
export type CredentialPrompt =
  | { id: string; kind: 'save-password'; origin: string; username: string; update: boolean }
  | { id: string; kind: 'create-passkey'; origin: string; rpId: string; userName: string; securityKey: boolean; replaces: boolean }
  | { id: string; kind: 'use-passkey'; origin: string; rpId: string; accounts: PasskeyAccount[]; securityKey: boolean }
  | { id: string; kind: 'passkey-exists'; origin: string; rpId: string };

export type CredentialAnswer =
  | { action: 'cancel' }
  | { action: 'save' }
  | { action: 'never' }
  | { action: 'create' }
  | { action: 'security-key' }
  | { action: 'use'; credentialId: string };

/** A browser profile whose passwords Havril can copy. */
export interface CredentialImportSource {
  id: string;
  browser: string;
  profile: string;
}

export interface CredentialImportResult {
  canceled: boolean;
  /** Passwords added or replaced by newer ones. */
  passwords: number;
  passkeys: number;
  /** Entries Havril already had. */
  unchanged: number;
  /** Entries without a usable address, password or key. */
  skipped: number;
  /** The file that was read, so the user can be offered to delete it. */
  file?: string;
}

// ---- Which sites may use what ----------------------------------------------------------------------------------------

/**
 * Suffixes under which each name belongs to someone different, so `a.github.io` and `b.github.io` are different sites.
 * A full public-suffix list is large; this covers common country suffixes and hosting platforms. A suffix missing from
 * the list makes sites under it look like one site, which only widens which saved passwords Havril *offers*; the user
 * still picks one, and the menu names the site each came from.
 */
const SHARED_SUFFIXES = new Set([
  'co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'net.uk', 'nhs.uk', 'police.uk', 'sch.uk',
  'co.jp', 'ne.jp', 'or.jp', 'ac.jp', 'go.jp', 'com.au', 'net.au', 'org.au', 'edu.au', 'gov.au', 'id.au',
  'co.nz', 'org.nz', 'net.nz', 'govt.nz', 'ac.nz', 'com.br', 'net.br', 'org.br', 'gov.br', 'com.cn', 'net.cn', 'org.cn',
  'gov.cn', 'edu.cn', 'com.mx', 'org.mx', 'gob.mx', 'com.ar', 'gob.ar', 'com.tr', 'gov.tr', 'com.tw', 'org.tw',
  'co.kr', 'or.kr', 'go.kr', 'co.in', 'net.in', 'org.in', 'gov.in', 'ac.in', 'co.za', 'org.za', 'gov.za', 'ac.za',
  'com.sg', 'gov.sg', 'edu.sg', 'com.hk', 'gov.hk', 'com.my', 'gov.my', 'co.id', 'go.id', 'ac.id', 'co.il', 'org.il',
  'ac.il', 'com.ua', 'gov.ua', 'com.pl', 'co.th', 'go.th', 'ac.th', 'com.vn', 'gov.vn', 'com.ph', 'gov.ph', 'com.ng',
  'gov.ng', 'com.eg', 'gov.eg', 'com.sa', 'gov.sa', 'co.ke', 'go.ke', 'ac.ke', 'com.pk', 'gov.pk', 'com.co', 'gov.co',
  'com.pe', 'gob.pe', 'com.ve', 'com.ec', 'com.uy', 'com.py', 'com.bo', 'co.ug', 'co.tz', 'co.zw', 'co.rw', 'gov.rw',
  'ac.rw', 'com.gh', 'gov.gh', 'com.et', 'co.ma', 'gov.ma', 'com.tn', 'com.qa', 'gov.qa', 'com.kw', 'com.bh',
  'com.om', 'co.ae', 'gov.ae', 'ac.ae', 'com.lb', 'com.jo', 'com.cy', 'com.mt', 'com.gr', 'com.pt', 'com.es',
  'co.at', 'or.at', 'gv.at', 'co.hu', 'com.ru', 'com.kz', 'com.np', 'com.bd', 'gov.bd', 'com.lk', 'gov.lk',
  'github.io', 'gitlab.io', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'herokuapp.com', 'web.app',
  'firebaseapp.com', 'appspot.com', 'blogspot.com', 'azurewebsites.net', 'cloudfront.net', 'fly.dev', 'onrender.com',
  'glitch.me', 'surge.sh', 'ngrok.io', 'ngrok-free.app', 'myshopify.com', 's3.amazonaws.com', 'readthedocs.io',
  'bitbucket.io', 'codeberg.page', 'deno.dev', 'railway.app', 'up.railway.app', 'translate.goog'
]);

const isIpAddress = (host: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[');

/** The registrable part of a host name, such as `github.com` for `gist.github.com`. IP addresses stand alone. */
export function siteOf(host: string) {
  const name = host.toLowerCase().replace(/\.$/, '');
  if (isIpAddress(name) || !name.includes('.')) return name;
  const labels = name.split('.');
  for (let size = Math.min(3, labels.length - 1); size >= 2; size -= 1) {
    if (SHARED_SUFFIXES.has(labels.slice(-size).join('.'))) return labels.slice(-(size + 1)).join('.');
  }
  return labels.slice(-2).join('.');
}

/** The origin of `url`, if it is an http(s) address. Addresses without a scheme are taken as https. */
export function webOrigin(url: string) {
  const text = url.trim();
  if (!text) return undefined;
  try {
    const parsed = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return undefined;
    if (!parsed.hostname) return undefined;
    return parsed.origin;
  } catch {
    return undefined;
  }
}

/** Pages that are a secure context: https, or http on this computer. Only they can use saved credentials safely. */
export function isTrustworthyOrigin(origin: string) {
  try {
    const { protocol, hostname } = new URL(origin);
    return protocol === 'https:' || (protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname));
  } catch {
    return false;
  }
}

/**
 * Whether a password saved for `savedOrigin` may be offered on a page at `pageOrigin`. `exact` is the same origin.
 * `site` is another address of the same site, such as `accounts.example.com` for `example.com`, or the https version of
 * an http address. An https password is never offered to an http page.
 */
export function loginMatch(savedOrigin: string, pageOrigin: string): 'exact' | 'site' | undefined {
  let saved: URL;
  let page: URL;
  try { saved = new URL(savedOrigin); page = new URL(pageOrigin); } catch { return undefined; }
  const schemes = new Set([saved.protocol, page.protocol]);
  if ([...schemes].some((scheme) => scheme !== 'https:' && scheme !== 'http:')) return undefined;
  if (saved.protocol === 'https:' && page.protocol === 'http:') return undefined;
  // An http password may move to https on the default ports; otherwise the port must be the same.
  if (saved.protocol === page.protocol ? saved.port !== page.port : Boolean(saved.port || page.port)) return undefined;
  if (saved.hostname === page.hostname) return saved.protocol === page.protocol ? 'exact' : 'site';
  if (isIpAddress(saved.hostname) || isIpAddress(page.hostname)) return undefined;
  return siteOf(saved.hostname) === siteOf(page.hostname) ? 'site' : undefined;
}

/**
 * Whether a page at `origin` may use passkeys for relying party `rpId`: the page's host or a parent domain of it, but
 * never a public suffix such as `co.uk`. WebAuthn requires a secure context.
 */
export function isValidRpId(rpId: string, origin: string) {
  if (!isTrustworthyOrigin(origin)) return false;
  const host = new URL(origin).hostname.toLowerCase();
  const id = rpId.toLowerCase();
  if (!id || /\s/.test(id) || id.startsWith('.') || id.endsWith('.')) return false;
  if (id === host) return true;
  if (isIpAddress(host) || !host.endsWith(`.${id}`)) return false;
  return id.length >= siteOf(host).length;
}

/** `https://github.com` reads as `github.com`; other schemes and ports stay visible. */
export function displayOrigin(origin: string) {
  try {
    const url = new URL(origin);
    return url.protocol === 'https:' ? url.host : `${url.protocol}//${url.host}`;
  } catch {
    return origin;
  }
}

// ---- Settings ----------------------------------------------------------------------------------------------------

/** What the Settings pop-up configures for passwords. */
export interface CredentialSettings {
  /** List saved passwords under sign-in fields. */
  autofill: boolean;
  /** Offer to save a password after a sign-in form is sent. */
  offerToSave: boolean;
  /** Ask for Touch ID before showing or copying a password. */
  confirmReveal: boolean;
  /** Bring in new passwords from `importFrom` each time Havril opens. */
  autoImport: boolean;
  /** The browser profiles to import from, by `CredentialImportSource.id`. */
  importFrom: string[];
  /** Whether the user has answered Havril's offer to import from other browsers. */
  importOffered: boolean;
}

export const DEFAULT_CREDENTIAL_SETTINGS: CredentialSettings = {
  autofill: true, offerToSave: true, confirmReveal: true, autoImport: false, importFrom: [], importOffered: false
};

/** `changes` laid over `base`, keeping only known settings of the right type. Reads stored settings and checks updates. */
export function credentialSettings(changes: unknown, base: CredentialSettings = DEFAULT_CREDENTIAL_SETTINGS): CredentialSettings {
  const next = { ...base, importFrom: [...base.importFrom] };
  if (!changes || typeof changes !== 'object') return next;
  const given = changes as Record<string, unknown>;
  for (const key of ['autofill', 'offerToSave', 'confirmReveal', 'autoImport', 'importOffered'] as const) {
    if (typeof given[key] === 'boolean') next[key] = given[key];
  }
  if (Array.isArray(given.importFrom)) {
    next.importFrom = [...new Set(given.importFrom.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= 200))].slice(0, 50);
  }
  return next;
}

/** How importing from other browsers went, when Havril did it on its own or from Settings. */
export interface BrowserImportReport {
  at: number;
  /** Passwords added, or replaced by newer ones. */
  passwords: number;
  /** Browsers whose passwords Havril read. */
  browsers: string[];
  /** Browsers Havril couldn't read. `denied` means the user refused macOS's prompt, so Havril stopped importing from it. */
  failures: Array<{ browser: string; message: string; denied: boolean }>;
}

/** What the Settings pop-up shows. */
export interface CredentialSettingsView {
  settings: CredentialSettings;
  /** Browser profiles with saved passwords on this Mac. */
  sources: CredentialImportSource[];
  /** Whether this Mac has Touch ID. */
  touchId: boolean;
  /** Whether Havril can read other browsers' keys itself, which importing automatically needs. */
  automaticImport: boolean;
  lastImport?: BrowserImportReport;
  /** Sites the user asked Havril never to offer saving for. */
  neverSave: string[];
}

/** A one-line summary of a browser import, for a notice. */
export function describeBrowserImport(report: BrowserImportReport) {
  const failed = report.failures.map((failure) => failure.message).join(' ');
  if (!report.browsers.length) return failed || 'No browsers to import from.';
  const from = report.browsers.length === 1 ? report.browsers[0] : `${report.browsers.slice(0, -1).join(', ')} and ${report.browsers.at(-1)}`;
  const done = report.passwords
    ? `Imported ${report.passwords} ${report.passwords === 1 ? 'password' : 'passwords'} from ${from}.`
    : `Your passwords from ${from} are up to date.`;
  return failed ? `${done} ${failed}` : done;
}
