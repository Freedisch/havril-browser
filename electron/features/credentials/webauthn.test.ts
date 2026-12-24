import assert from 'node:assert/strict';
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { test } from 'node:test';
import { decodeCbor, encodeCbor, type CborValue } from './cbor';
import { chooseAlgorithm, createCredential, EDDSA, ES256, getAssertion, keyAlgorithm, parseCreateRequest, parseGetRequest, RS256, type Ceremony } from './webauthn';

// These tests check Havril's answers the way a website's server would (WebAuthn §7.1 and §7.2).

const b64 = (value: string) => Buffer.from(value, 'base64url');
const ceremony = (overrides: Partial<Ceremony> = {}): Ceremony => ({
  origin: 'https://login.example.com', rpId: 'example.com', challenge: Buffer.from('a challenge of sixteen+ bytes'), userVerified: true, ...overrides
});

/** Reads authenticator data as a relying party does. */
function readAuthData(authData: Buffer) {
  const flags = authData[32];
  const result = { rpIdHash: authData.subarray(0, 32), flags, signCount: authData.readUInt32BE(33), credentialId: undefined as Buffer | undefined, cose: undefined as Map<CborValue, CborValue> | undefined, aaguid: undefined as Buffer | undefined };
  if (flags & 0x40) {
    result.aaguid = authData.subarray(37, 53);
    const length = authData.readUInt16BE(53);
    result.credentialId = authData.subarray(55, 55 + length);
    const { value, end } = decodeCbor(authData, 55 + length);
    assert.equal(end, authData.length, 'no bytes after the public key');
    result.cose = value as Map<CborValue, CborValue>;
  }
  return result;
}

/** Turns a COSE key back into a key Node can verify with. */
function publicKeyFromCose(cose: Map<CborValue, CborValue>) {
  const part = (label: number) => Buffer.from(cose.get(label) as Uint8Array).toString('base64url');
  if (cose.get(1) === 2) return createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: part(-2), y: part(-3) }, format: 'jwk' });
  if (cose.get(1) === 1) return createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: part(-2) }, format: 'jwk' });
  return createPublicKey({ key: { kty: 'RSA', n: part(-1), e: part(-2) }, format: 'jwk' });
}

for (const algorithm of [ES256, EDDSA]) {
  test(`a new ${algorithm === ES256 ? 'ES256' : 'EdDSA'} passkey registers and signs in the way a website checks`, () => {
    const created = createCredential(ceremony(), algorithm, true);
    const { credential } = created;

    const clientData = JSON.parse(b64(credential.clientDataJSON).toString('utf8'));
    assert.deepEqual(clientData, { type: 'webauthn.create', challenge: ceremony().challenge.toString('base64url'), origin: 'https://login.example.com', crossOrigin: false });

    const attestation = decodeCbor(b64(credential.attestationObject)).value as Map<CborValue, CborValue>;
    assert.deepEqual([...attestation.keys()], ['fmt', 'attStmt', 'authData']);
    assert.equal(attestation.get('fmt'), 'none');
    const authData = Buffer.from(attestation.get('authData') as Uint8Array);
    assert.deepEqual(authData, b64(credential.authenticatorData));

    const parsed = readAuthData(authData);
    assert.deepEqual(parsed.rpIdHash, createHash('sha256').update('example.com').digest());
    assert.equal(parsed.flags & 0x01, 0x01, 'user present');
    assert.equal(parsed.flags & 0x04, 0x04, 'user verified');
    assert.equal(parsed.flags & 0x08, 0x08, 'backup eligible');
    assert.equal(parsed.flags & 0x10, 0, 'not backed up');
    assert.equal(parsed.signCount, 0);
    assert.deepEqual(parsed.aaguid, Buffer.alloc(16));
    assert.equal(parsed.credentialId!.toString('base64url'), credential.id);
    assert.equal(parsed.cose!.get(3), algorithm);
    assert.equal(credential.publicKeyAlgorithm, algorithm);
    assert.deepEqual(credential.extensions, { credProps: { rk: true } });

    // getPublicKey() and the COSE key name the same key.
    const publicKey = publicKeyFromCose(parsed.cose!);
    assert.deepEqual(publicKey.export({ type: 'spki', format: 'der' }), b64(credential.publicKey));

    const privateKey = createPrivateKey({ key: created.privateKey, format: 'der', type: 'pkcs8' });
    assert.equal(keyAlgorithm(privateKey), algorithm);
    const signIn = ceremony({ challenge: Buffer.from('another challenge, for signing in') });
    const { assertion, signCount } = getAssertion(signIn, {
      credentialId: created.credentialId, userHandle: Buffer.from('user-1'), privateKey, algorithm, signCount: 0, backupEligible: true, backupState: false
    });
    assert.equal(signCount, 0, 'a counter that starts at zero stays there');
    assert.equal(assertion.id, credential.id);
    assert.equal(b64(assertion.userHandle).toString(), 'user-1');
    const signInData = JSON.parse(b64(assertion.clientDataJSON).toString('utf8'));
    assert.equal(signInData.type, 'webauthn.get');
    assert.equal(signInData.challenge, signIn.challenge.toString('base64url'));
    const assertionAuthData = b64(assertion.authenticatorData);
    assert.equal(assertionAuthData.length, 37, 'no attested data when signing in');
    const signed = Buffer.concat([assertionAuthData, createHash('sha256').update(b64(assertion.clientDataJSON)).digest()]);
    assert.ok(verify(algorithm === EDDSA ? null : 'sha256', signed, publicKey, b64(assertion.signature)));
  });
}

test('signing in keeps an imported passkey\'s counter and backup flags moving forward', () => {
  const created = createCredential(ceremony(), ES256, false);
  const privateKey = createPrivateKey({ key: created.privateKey, format: 'der', type: 'pkcs8' });
  const { assertion, signCount } = getAssertion(ceremony({ userVerified: false }), {
    credentialId: created.credentialId, userHandle: Buffer.from([1, 2, 3]), privateKey, algorithm: ES256, signCount: 41, backupEligible: true, backupState: true
  });
  const authData = readAuthData(b64(assertion.authenticatorData));
  assert.equal(signCount, 42);
  assert.equal(authData.signCount, 42);
  assert.equal(authData.flags, 0x01 | 0x08 | 0x10);
  assert.deepEqual(created.credential.extensions, {});
});

test('frames from another origin say so in their client data', () => {
  const { credential } = createCredential(ceremony({ origin: 'https://auth.example.com', topOrigin: 'https://shop.example' }), ES256, false);
  const clientData = JSON.parse(b64(credential.clientDataJSON).toString('utf8'));
  assert.equal(clientData.crossOrigin, true);
  assert.equal(clientData.topOrigin, 'https://shop.example');
});

test('imported RSA keys sign with RS256', () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  assert.equal(keyAlgorithm(pair.privateKey), RS256);
  const { assertion } = getAssertion(ceremony(), {
    credentialId: Buffer.from('rsa'), userHandle: Buffer.from('u'), privateKey: pair.privateKey, algorithm: RS256, signCount: 0, backupEligible: true, backupState: true
  });
  const signed = Buffer.concat([b64(assertion.authenticatorData), createHash('sha256').update(b64(assertion.clientDataJSON)).digest()]);
  assert.ok(verify('sha256', signed, pair.publicKey, b64(assertion.signature)));
});

test('requests from pages are read strictly', () => {
  const challenge = Buffer.from('0123456789abcdef').toString('base64url');
  const request = parseCreateRequest({
    rp: { name: 'Example' }, user: { id: 'dXNlcg', name: 'ada', displayName: 'Ada' }, challenge,
    pubKeyCredParams: [{ type: 'public-key', alg: RS256 }, { type: 'public-key', alg: ES256 }],
    excludeCredentials: [{ type: 'public-key', id: 'AQID' }, { type: 'other', id: 'BAUG' }],
    authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required' }, extensions: { credProps: true }
  });
  assert.ok(request);
  assert.deepEqual(request.algorithms, [RS256, ES256]);
  assert.equal(chooseAlgorithm(request.algorithms), ES256);
  assert.deepEqual(request.excludeCredentials, [Buffer.from([1, 2, 3])]);
  assert.equal(request.userVerification, 'required');
  assert.equal(request.attachment, 'platform');
  assert.equal(request.credProps, true);

  assert.deepEqual(parseCreateRequest({ rp: {}, user: { id: 'dXNlcg' }, challenge, pubKeyCredParams: [] })?.algorithms, [ES256, RS256]);
  assert.equal(chooseAlgorithm([RS256]), undefined);
  assert.equal(parseCreateRequest({ rp: {}, user: { id: 'not base64!' }, challenge }), undefined);
  assert.equal(parseCreateRequest({ rp: {}, user: { id: Buffer.alloc(65).toString('base64url') }, challenge }), undefined, 'user IDs are at most 64 bytes');
  assert.equal(parseCreateRequest({ rp: { id: 5 }, user: { id: 'dXNlcg' }, challenge }), undefined);
  assert.equal(parseGetRequest({ challenge: '' }, false), undefined);
  assert.equal(parseGetRequest({ challenge, userVerification: 'whatever' }, true)?.userVerification, 'preferred');
});

test('the CBOR encoder writes the canonical forms WebAuthn uses', () => {
  assert.equal(encodeCbor(new Map<number, number>([[1, 2], [3, -7], [-1, 1]])).toString('hex'), 'a30102032620' + '01');
  assert.equal(encodeCbor(-257).toString('hex'), '390100');
  assert.equal(encodeCbor(500).toString('hex'), '1901f4');
  assert.deepEqual(decodeCbor(encodeCbor([true, null, 'text', new Uint8Array([9])])).value, [true, null, 'text', new Uint8Array([9])]);
});
