import { createPrivateKey } from 'node:crypto';
import { webOrigin } from '../../../shared/credentials';
import type { ImportedLogin, ImportedPasskey } from '../../db/vault';
import { keyAlgorithm } from './webauthn';

// Passkeys can leave a password manager only in a few file formats. Havril reads these:
//  - Bitwarden's JSON export, unencrypted (its passwords come along too);
//  - KeePassXC's single-passkey `.passkey` file;
//  - the FIDO Alliance Credential Exchange Format (CXF) as JSON.
// Passkeys in iCloud Keychain and Google Password Manager cannot be exported to a file.

type Json = Record<string, unknown>;
const object = (value: unknown): Json | undefined => value && typeof value === 'object' && !Array.isArray(value) ? value as Json : undefined;
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const text = (value: unknown) => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
/** CXF wraps field values as `{ fieldType, value }`. */
const field = (value: unknown) => text(object(value)?.value ?? value);
const base64 = (value: unknown) => Buffer.from(text(value).trim(), 'base64url');
const time = (value: unknown) => {
  if (typeof value === 'number' && value > 0) return value < 1e11 ? value * 1000 : value;
  const parsed = Date.parse(text(value));
  return Number.isNaN(parsed) ? undefined : parsed;
};

export interface CredentialFile {
  format: string;
  logins: ImportedLogin[];
  passkeys: ImportedPasskey[];
  skipped: number;
}

/** A private key WebAuthn can use, as PKCS #8 DER, with its algorithm. Undefined for anything else. */
function usableKey(key: string | Buffer) {
  try {
    const privateKey = typeof key === 'string' ? createPrivateKey(key) : createPrivateKey({ key, format: 'der', type: 'pkcs8' });
    const algorithm = keyAlgorithm(privateKey);
    return algorithm === undefined ? undefined : { privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }), algorithm };
  } catch {
    return undefined;
  }
}

/** Bitwarden stores its own credential IDs as UUIDs and others' as `b64.` followed by base64url. */
function bitwardenCredentialId(value: string) {
  if (value.startsWith('b64.')) return base64(value.slice(4));
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value) ? Buffer.from(value.replace(/-/g, ''), 'hex') : Buffer.alloc(0);
}

function passkey(fields: { credentialId: Buffer; rpId: string; rpName?: string; userHandle: Buffer; userName: string; userDisplayName?: string; key: string | Buffer; signCount?: number; createdAt?: number }): ImportedPasskey | undefined {
  const key = usableKey(fields.key);
  const rpId = fields.rpId.trim().toLowerCase();
  if (!key || !rpId || !fields.credentialId.length) return undefined;
  return {
    credentialId: fields.credentialId, rpId, rpName: fields.rpName || undefined, userHandle: fields.userHandle,
    userName: fields.userName || fields.userDisplayName || '', userDisplayName: fields.userDisplayName || undefined,
    privateKey: key.privateKey, algorithm: key.algorithm, signCount: Math.max(0, Math.floor(fields.signCount ?? 0)) || 0, createdAt: fields.createdAt
  };
}

function readBitwarden(data: Json): CredentialFile {
  if (data.encrypted === true) {
    throw new Error('This Bitwarden export is encrypted. In Bitwarden, export the vault again as “.json” (not “.json (Encrypted)”), then import that file.');
  }
  const result: CredentialFile = { format: 'Bitwarden', logins: [], passkeys: [], skipped: 0 };
  for (const entry of list(data.items)) {
    const item = object(entry);
    const login = object(item?.login);
    if (!item || item.type !== 1 || !login) { result.skipped += 1; continue; }
    const origins = [...new Set(list(login.uris).map((uri) => webOrigin(text(object(uri)?.uri))).filter((origin): origin is string => Boolean(origin)))];
    const password = text(login.password);
    if (password && origins.length) {
      for (const origin of origins) {
        result.logins.push({ origin, username: text(login.username), password, title: text(item.name) || undefined, createdAt: time(item.creationDate), updatedAt: time(login.passwordRevisionDate) ?? time(item.revisionDate) });
      }
    } else if (password) result.skipped += 1;
    for (const credential of list(login.fido2Credentials).map(object)) {
      if (!credential) continue;
      const imported = passkey({
        credentialId: bitwardenCredentialId(text(credential.credentialId)), rpId: text(credential.rpId), rpName: text(credential.rpName),
        userHandle: base64(credential.userHandle), userName: text(credential.userName) || text(login.username), userDisplayName: text(credential.userDisplayName),
        key: base64(credential.keyValue), signCount: Number(text(credential.counter)), createdAt: time(credential.creationDate)
      });
      if (imported) result.passkeys.push(imported); else result.skipped += 1;
    }
  }
  return result;
}

function readKeePassXC(data: Json): CredentialFile {
  const imported = passkey({
    credentialId: base64(data.credentialId), rpId: text(data.relyingParty), userHandle: base64(data.userHandle),
    userName: text(data.username), key: text(data.privateKey)
  });
  return { format: 'KeePassXC', logins: [], passkeys: imported ? [imported] : [], skipped: imported ? 0 : 1 };
}

function readCredentialExchange(data: Json): CredentialFile {
  const result: CredentialFile = { format: text(data.exporterDisplayName) || 'Credential Exchange', logins: [], passkeys: [], skipped: 0 };
  for (const account of list(data.accounts).map(object)) {
    for (const item of list(account?.items).map(object)) {
      if (!item) continue;
      const scopeUrls = list(object(item.scope)?.urls).map(text);
      for (const credential of list(item.credentials).map(object)) {
        if (!credential) continue;
        if (credential.type === 'passkey') {
          const imported = passkey({
            credentialId: base64(credential.credentialId), rpId: text(credential.rpId), userHandle: base64(credential.userHandle),
            userName: text(credential.username), userDisplayName: text(credential.userDisplayName), key: base64(credential.key),
            createdAt: time(item.creationAt)
          });
          if (imported) result.passkeys.push(imported); else result.skipped += 1;
        } else if (credential.type === 'basic-auth') {
          const password = field(credential.password);
          const urls = [...scopeUrls, ...list(credential.urls).map(text)];
          const origins = [...new Set(urls.map(webOrigin).filter((origin): origin is string => Boolean(origin)))];
          if (!password || !origins.length) { result.skipped += 1; continue; }
          for (const origin of origins) {
            result.logins.push({ origin, username: field(credential.username), password, title: text(item.title) || undefined, createdAt: time(item.creationAt), updatedAt: time(item.modifiedAt) });
          }
        }
      }
    }
  }
  return result;
}

/** Reads a JSON export of passwords and passkeys. */
export function readCredentialFile(json: string): CredentialFile {
  let data: Json | undefined;
  try { data = object(JSON.parse(json.replace(/^\uFEFF/, ''))); } catch { data = undefined; }
  if (data && Array.isArray(data.items) && 'encrypted' in data) return readBitwarden(data);
  if (data && typeof data.privateKey === 'string' && 'relyingParty' in data) return readKeePassXC(data);
  if (data && Array.isArray(data.accounts)) return readCredentialExchange(data);
  throw new Error('Havril can read passkeys from Bitwarden JSON exports, KeePassXC .passkey files and Credential Exchange (CXF) files.');
}
