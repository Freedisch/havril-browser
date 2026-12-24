import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import { encodeCbor, type CborValue } from './cbor';

// Havril's passkey authenticator: the WebAuthn data a platform authenticator returns, made from keys Havril keeps.
// Spec: https://www.w3.org/TR/webauthn-3/. Everything here is pure, so tests can check it the way a website would.

export const ES256 = -7;
export const EDDSA = -8;
export const RS256 = -257;
/** Algorithms Havril creates new passkeys with, best first. Imported RS256 keys can still sign in. */
const NEW_KEY_ALGORITHMS = [ES256, EDDSA];

const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const FLAG_BACKUP_ELIGIBLE = 0x08;
const FLAG_BACKED_UP = 0x10;
const FLAG_ATTESTED = 0x40;
/** Havril does not identify itself to websites: with "none" attestation the authenticator model stays blank. */
const AAGUID = Buffer.alloc(16);

export type UserVerification = 'required' | 'preferred' | 'discouraged';

/** `navigator.credentials.create()`, as the page's preload passes it on. */
export interface CreateRequest {
  rp: { id?: string; name: string };
  user: { id: Buffer; name: string; displayName: string };
  challenge: Buffer;
  /** COSE algorithms the site accepts, in its order of preference. */
  algorithms: number[];
  excludeCredentials: Buffer[];
  attachment?: 'platform' | 'cross-platform';
  userVerification: UserVerification;
  credProps: boolean;
  hints: string[];
}

/** `navigator.credentials.get()`, as the page's preload passes it on. */
export interface GetRequest {
  rpId?: string;
  challenge: Buffer;
  allowCredentials: Buffer[];
  userVerification: UserVerification;
  /** Passkeys offered in the page's own sign-in field instead of a dialog. */
  conditional: boolean;
  hints: string[];
}

/** What the page receives for a new passkey. Binary values are base64url. */
export interface CreatedCredential {
  id: string;
  clientDataJSON: string;
  attestationObject: string;
  authenticatorData: string;
  publicKey: string;
  publicKeyAlgorithm: number;
  transports: string[];
  extensions: { credProps?: { rk: boolean } };
}

/** What the page receives when it signs in with a passkey. Binary values are base64url. */
export interface Assertion {
  id: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
  userHandle: string;
}

/** A stored passkey, ready to sign. */
export interface PasskeyKey {
  credentialId: Buffer;
  userHandle: Buffer;
  privateKey: KeyObject;
  algorithm: number;
  signCount: number;
  backupEligible: boolean;
  backupState: boolean;
}

export interface Ceremony {
  /** The requesting frame's origin. */
  origin: string;
  /** The top-level page's origin, when the request comes from a frame of another origin. */
  topOrigin?: string;
  rpId: string;
  challenge: Buffer;
  userVerified: boolean;
}

// ---- Reading requests from pages -------------------------------------------------------------------------------------

const BASE64URL = /^[A-Za-z0-9_-]*={0,2}$/;
const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const text = (value: unknown, limit = 256) => typeof value === 'string' ? value.slice(0, limit) : '';
function bytes(value: unknown, limit: number) {
  if (typeof value !== 'string' || value.length > limit * 2 || !BASE64URL.test(value)) return undefined;
  const decoded = Buffer.from(value, 'base64url');
  return decoded.length <= limit ? decoded : undefined;
}
const verification = (value: unknown): UserVerification => value === 'required' || value === 'discouraged' ? value : 'preferred';
function credentialIds(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 256).flatMap((entry) => {
    const descriptor = record(entry);
    const id = descriptor?.type === 'public-key' ? bytes(descriptor.id, 1023) : undefined;
    return id?.length ? [id] : [];
  });
}
const hints = (value: unknown) => Array.isArray(value) ? value.filter((hint): hint is string => typeof hint === 'string').slice(0, 8) : [];

/** Returns undefined for anything malformed, so the browser's own implementation can report the error. */
export function parseCreateRequest(raw: unknown): CreateRequest | undefined {
  const options = record(raw);
  const rp = record(options?.rp);
  const user = record(options?.user);
  const selection = record(options?.authenticatorSelection);
  if (!options || !rp || !user) return undefined;
  const challenge = bytes(options.challenge, 4096);
  const userId = bytes(user.id, 64);
  if (!challenge?.length || !userId?.length) return undefined;
  if (rp.id !== undefined && typeof rp.id !== 'string') return undefined;
  const params = Array.isArray(options.pubKeyCredParams) ? options.pubKeyCredParams : [];
  const algorithms = params.flatMap((entry) => {
    const param = record(entry);
    return param?.type === 'public-key' && Number.isInteger(param.alg) ? [param.alg as number] : [];
  });
  const attachment = selection?.authenticatorAttachment;
  return {
    rp: { id: rp.id as string | undefined, name: text(rp.name) },
    user: { id: userId, name: text(user.name), displayName: text(user.displayName) },
    challenge,
    // With no parameters given, WebAuthn falls back to ES256 and RS256.
    algorithms: params.length ? algorithms : [ES256, RS256],
    excludeCredentials: credentialIds(options.excludeCredentials),
    attachment: attachment === 'platform' || attachment === 'cross-platform' ? attachment : undefined,
    userVerification: verification(selection?.userVerification),
    credProps: record(options.extensions)?.credProps === true,
    hints: hints(options.hints)
  };
}

export function parseGetRequest(raw: unknown, conditional: boolean): GetRequest | undefined {
  const options = record(raw);
  if (!options) return undefined;
  const challenge = bytes(options.challenge, 4096);
  if (!challenge?.length) return undefined;
  if (options.rpId !== undefined && typeof options.rpId !== 'string') return undefined;
  return {
    rpId: options.rpId as string | undefined,
    challenge,
    allowCredentials: credentialIds(options.allowCredentials),
    userVerification: verification(options.userVerification),
    conditional,
    hints: hints(options.hints)
  };
}

/** The algorithm for a new passkey: the site's first choice among those Havril creates. */
export function chooseAlgorithm(algorithms: number[]) {
  return algorithms.find((algorithm) => NEW_KEY_ALGORITHMS.includes(algorithm));
}

// ---- Keys ------------------------------------------------------------------------------------------------------------

/** The COSE algorithm a private key signs with, or undefined if WebAuthn has no place for it. */
export function keyAlgorithm(key: KeyObject) {
  if (key.asymmetricKeyType === 'ec') return key.asymmetricKeyDetails?.namedCurve === 'prime256v1' ? ES256 : undefined;
  if (key.asymmetricKeyType === 'ed25519') return EDDSA;
  if (key.asymmetricKeyType === 'rsa') return RS256;
  return undefined;
}

/** The public key as a COSE_Key, the form authenticator data carries. */
export function coseKey(publicKey: KeyObject, algorithm: number) {
  const jwk = publicKey.export({ format: 'jwk' });
  const field = (value: string | undefined) => Buffer.from(value ?? '', 'base64url');
  // Keys in canonical CBOR order: 1 (kty), 3 (alg), then -1, -2, -3.
  if (algorithm === ES256) return encodeCbor(new Map<number, number | Buffer>([[1, 2], [3, ES256], [-1, 1], [-2, field(jwk.x)], [-3, field(jwk.y)]]));
  if (algorithm === EDDSA) return encodeCbor(new Map<number, number | Buffer>([[1, 1], [3, EDDSA], [-1, 6], [-2, field(jwk.x)]]));
  if (algorithm === RS256) return encodeCbor(new Map<number, number | Buffer>([[1, 3], [3, RS256], [-1, field(jwk.n)], [-2, field(jwk.e)]]));
  throw new Error('Unsupported passkey algorithm');
}

function newKeyPair(algorithm: number) {
  if (algorithm === ES256) return generateKeyPairSync('ec', { namedCurve: 'P-256' });
  if (algorithm === EDDSA) return generateKeyPairSync('ed25519');
  throw new Error('Unsupported passkey algorithm');
}

// ---- Ceremonies ------------------------------------------------------------------------------------------------------

function clientData(type: 'webauthn.create' | 'webauthn.get', { challenge, origin, topOrigin }: Ceremony) {
  // The order matters: WebAuthn lets websites check this JSON by its prefix.
  const data: Record<string, unknown> = { type, challenge: challenge.toString('base64url'), origin, crossOrigin: Boolean(topOrigin) };
  if (topOrigin) data.topOrigin = topOrigin;
  return Buffer.from(JSON.stringify(data), 'utf8');
}

function authenticatorData(rpId: string, flags: number, signCount: number, attested?: Buffer) {
  const counter = Buffer.alloc(4);
  counter.writeUInt32BE(signCount >>> 0);
  const rpIdHash = createHash('sha256').update(rpId, 'utf8').digest();
  return Buffer.concat([rpIdHash, Buffer.from([flags]), counter, ...(attested ? [attested] : [])]);
}

const sha256 = (data: Buffer) => createHash('sha256').update(data).digest();

/** Makes a new passkey. The private key comes back as PKCS #8 for the vault; the rest is the page's answer. */
export function createCredential(ceremony: Ceremony, algorithm: number, credProps: boolean) {
  const { privateKey, publicKey } = newKeyPair(algorithm);
  const credentialId = randomBytes(16);
  const idLength = Buffer.alloc(2);
  idLength.writeUInt16BE(credentialId.length);
  const attested = Buffer.concat([AAGUID, idLength, credentialId, coseKey(publicKey, algorithm)]);
  const flags = FLAG_USER_PRESENT | (ceremony.userVerified ? FLAG_USER_VERIFIED : 0) | FLAG_BACKUP_ELIGIBLE | FLAG_ATTESTED;
  const authData = authenticatorData(ceremony.rpId, flags, 0, attested);
  // Keys in canonical CBOR order: shorter keys first.
  const attestationObject = encodeCbor(new Map<string, CborValue>([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]]));
  const credential: CreatedCredential = {
    id: credentialId.toString('base64url'),
    clientDataJSON: clientData('webauthn.create', ceremony).toString('base64url'),
    attestationObject: attestationObject.toString('base64url'),
    authenticatorData: authData.toString('base64url'),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64url'),
    publicKeyAlgorithm: algorithm,
    transports: ['internal'],
    extensions: credProps ? { credProps: { rk: true } } : {}
  };
  return { credential, credentialId, privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }) };
}

/** Signs in with a stored passkey. `signCount` is the counter to store: a passkey that started at zero stays there. */
export function getAssertion(ceremony: Ceremony, passkey: PasskeyKey) {
  const signCount = passkey.signCount > 0 ? passkey.signCount + 1 : 0;
  const flags = FLAG_USER_PRESENT | (ceremony.userVerified ? FLAG_USER_VERIFIED : 0)
    | (passkey.backupEligible ? FLAG_BACKUP_ELIGIBLE : 0) | (passkey.backupEligible && passkey.backupState ? FLAG_BACKED_UP : 0);
  const authData = authenticatorData(ceremony.rpId, flags, signCount);
  const clientDataJSON = clientData('webauthn.get', ceremony);
  const signed = Buffer.concat([authData, sha256(clientDataJSON)]);
  const signature = sign(passkey.algorithm === EDDSA ? null : 'sha256', signed, passkey.privateKey);
  const assertion: Assertion = {
    id: passkey.credentialId.toString('base64url'),
    clientDataJSON: clientDataJSON.toString('base64url'),
    authenticatorData: authData.toString('base64url'),
    signature: signature.toString('base64url'),
    userHandle: passkey.userHandle.toString('base64url')
  };
  return { assertion, signCount };
}
