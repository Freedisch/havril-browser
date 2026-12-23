import { createPrivateKey } from 'node:crypto';
import type { WebContents, WebFrameMain } from 'electron';
import { isTrustworthyOrigin, isValidRpId, type PasskeyAccount } from '../../../shared/credentials';
import type { CredentialVault, StoredPasskey } from '../../db/vault';
import type { UserVerifier } from './keychain';
import type { CredentialPrompts } from './prompts';
import { chooseAlgorithm, createCredential, getAssertion, parseCreateRequest, parseGetRequest, type Assertion, type CreatedCredential, type GetRequest } from './webauthn';

/** What the page's `navigator.credentials` call gets back. `native` hands the call to Chromium, for security keys. */
export type PasskeyReply =
  | { kind: 'native' }
  | { kind: 'error'; name: 'NotAllowedError' | 'InvalidStateError' | 'SecurityError' | 'AbortError'; message: string }
  | { kind: 'created'; credential: CreatedCredential }
  | { kind: 'asserted'; credential: Assertion };

const NATIVE: PasskeyReply = { kind: 'native' };
const notAllowed = (): PasskeyReply => ({ kind: 'error', name: 'NotAllowedError', message: 'The operation either timed out or was not allowed.' });
const aborted = (): PasskeyReply => ({ kind: 'error', name: 'AbortError', message: 'The operation was aborted.' });

interface Site { origin: string }

/** A sign-in that waits for the user to pick a passkey in the page's own username field. */
interface ConditionalRequest { contents: WebContents; origin: string; rpId: string; request: GetRequest; site: Site; resolve(reply: PasskeyReply): void }

const frameKey = (frame: WebFrameMain) => `${frame.processId}:${frame.routingId}`;

/**
 * Havril's passkey authenticator. Pages ask through the WebAuthn shim in electron/preload/page-preload.ts; Havril asks the
 * user in the sidebar, confirms with Touch ID and answers with a passkey from the vault. Requests Havril can't serve,
 * and any the user sends to a security key, go to Chromium's own WebAuthn.
 */
export class PasskeyAuthenticator {
  private readonly conditional = new Map<string, ConditionalRequest>();
  private readonly pending = new Map<string, AbortController>();
  private readonly watched = new WeakSet<WebContents>();

  constructor(
    private readonly vault: CredentialVault,
    private readonly prompts: CredentialPrompts,
    private readonly verifier: UserVerifier,
    private readonly changed: () => void
  ) {}

  /** Whether this frame gets Havril's passkeys with Touch ID, which pages ask before offering passkeys. */
  userVerifying(frame: WebFrameMain) { return this.verifier.available && Boolean(this.site(frame)); }

  async create(contents: WebContents, frame: WebFrameMain, token: string, raw: unknown): Promise<PasskeyReply> {
    const site = this.site(frame);
    const request = parseCreateRequest(raw);
    if (!site || !request) return NATIVE;
    if (request.attachment === 'cross-platform' || ['security-key', 'hybrid'].includes(request.hints[0])) return NATIVE;
    const rpId = (request.rp.id ?? new URL(site.origin).hostname).toLowerCase();
    if (!isValidRpId(rpId, site.origin)) return { kind: 'error', name: 'SecurityError', message: 'This relying party ID is not allowed for this page.' };
    const algorithm = chooseAlgorithm(request.algorithms);
    // Without Touch ID Havril can't verify the user, so a site that insists goes to a security key.
    if (algorithm === undefined || (request.userVerification === 'required' && !this.verifier.available)) return NATIVE;

    return this.track(frame, token, async (signal) => {
      const excluded = request.excludeCredentials.some((id) => this.vault.passkey(id.toString('base64url'))?.rpId === rpId);
      if (excluded) {
        await this.prompts.ask({ kind: 'passkey-exists', origin: site.origin, rpId }, contents, signal);
        return signal.aborted ? aborted() : { kind: 'error', name: 'InvalidStateError', message: 'A passkey for this account is already saved in Havril.' };
      }
      const answer = await this.prompts.ask({
        kind: 'create-passkey', origin: site.origin, rpId, userName: request.user.name || request.user.displayName, securityKey: true,
        replaces: this.vault.hasPasskeyFor(rpId, request.user.id)
      }, contents, signal);
      if (signal.aborted) return aborted();
      if (answer.action === 'security-key') return NATIVE;
      if (answer.action !== 'create') return notAllowed();
      const userVerified = await this.verify(`save a passkey for ${rpId}`);
      if (userVerified === undefined) return notAllowed();
      if (signal.aborted) return aborted();
      const created = createCredential({ ...site, rpId, challenge: request.challenge, userVerified }, algorithm, request.credProps);
      await this.vault.addPasskey({
        credentialId: created.credentialId, rpId, rpName: request.rp.name, userHandle: request.user.id, userName: request.user.name,
        userDisplayName: request.user.displayName, algorithm, privateKey: created.privateKey
      });
      this.changed();
      return { kind: 'created', credential: created.credential };
    });
  }

  async get(contents: WebContents, frame: WebFrameMain, token: string, raw: unknown, conditional: boolean): Promise<PasskeyReply> {
    const site = this.site(frame);
    const request = parseGetRequest(raw, conditional);
    if (!site || !request) return NATIVE;
    const rpId = (request.rpId ?? new URL(site.origin).hostname).toLowerCase();
    if (!isValidRpId(rpId, site.origin)) return { kind: 'error', name: 'SecurityError', message: 'This relying party ID is not allowed for this page.' };
    // A page has one sign-in in progress at a time.
    this.endConditional(frame, aborted());

    if (conditional) {
      // Waits, as browsers do, until the user picks a passkey in the page or the page gives up.
      this.watch(contents);
      const key = frameKey(frame);
      return this.track(frame, token, (signal) => new Promise<PasskeyReply>((resolve) => {
        this.conditional.set(key, { contents, origin: site.origin, rpId, request, site, resolve });
        signal.addEventListener('abort', () => this.endConditional(key, aborted()), { once: true });
      }));
    }

    const candidates = this.candidates(rpId, request);
    if (!candidates.length || ['security-key', 'hybrid'].includes(request.hints[0])) return NATIVE;
    if (request.userVerification === 'required' && !this.verifier.available) return NATIVE;
    return this.track(frame, token, async (signal) => {
      const answer = await this.prompts.ask({ kind: 'use-passkey', origin: site.origin, rpId, accounts: candidates.map(account), securityKey: true }, contents, signal);
      if (signal.aborted) return aborted();
      if (answer.action === 'security-key') return NATIVE;
      if (answer.action !== 'use') return notAllowed();
      const userVerified = await this.verify(`sign in to ${rpId}`);
      if (userVerified === undefined) return notAllowed();
      return signal.aborted ? aborted() : this.sign(site, rpId, request, answer.credentialId, userVerified);
    });
  }

  /** The page's AbortSignal fired. */
  abort(frame: WebFrameMain, token: string) {
    this.pending.get(`${frameKey(frame)}|${token}`)?.abort();
  }

  /** Passkeys to list in the page's username field while it waits for one. */
  conditionalAccounts(frame: WebFrameMain): PasskeyAccount[] {
    const waiting = this.conditional.get(frameKey(frame));
    if (!waiting || waiting.origin !== frame.origin) return [];
    if (waiting.request.userVerification === 'required' && !this.verifier.available) return [];
    return this.candidates(waiting.rpId, waiting.request).map(account);
  }

  /** The user picked a passkey in the page's username field. Cancelling Touch ID leaves the page waiting. */
  async chooseConditional(frame: WebFrameMain, credentialId: string) {
    const waiting = this.conditional.get(frameKey(frame));
    if (!waiting || waiting.origin !== frame.origin) return;
    if (!this.candidates(waiting.rpId, waiting.request).some((passkey) => passkey.id === credentialId)) return;
    const userVerified = await this.verify(`sign in to ${waiting.rpId}`);
    if (userVerified === undefined || this.conditional.get(frameKey(frame)) !== waiting) return;
    this.conditional.delete(frameKey(frame));
    waiting.resolve(await this.sign(waiting.site, waiting.rpId, waiting.request, credentialId, userVerified));
  }

  private async sign(site: Site, rpId: string, request: GetRequest, credentialId: string, userVerified: boolean): Promise<PasskeyReply> {
    const passkey = this.candidates(rpId, request).find((candidate) => candidate.id === credentialId);
    if (!passkey) return notAllowed();
    try {
      const privateKey = createPrivateKey({ key: await this.vault.passkeyKey(passkey.id), format: 'der', type: 'pkcs8' });
      const { assertion, signCount } = getAssertion({ ...site, rpId, challenge: request.challenge, userVerified }, {
        credentialId: Buffer.from(passkey.id, 'base64url'), userHandle: Buffer.from(passkey.userHandle, 'base64url'), privateKey,
        algorithm: passkey.algorithm, signCount: passkey.signCount, backupEligible: passkey.backupEligible, backupState: passkey.backupState
      });
      this.vault.recordPasskeyUse(passkey.id, signCount);
      this.changed();
      return { kind: 'asserted', credential: assertion };
    } catch (error) {
      console.error('Passkey sign-in failed', error);
      return notAllowed();
    }
  }

  private candidates(rpId: string, request: GetRequest): StoredPasskey[] {
    const allowed = new Set(request.allowCredentials.map((id) => id.toString('base64url')));
    return this.vault.passkeysFor(rpId).filter((passkey) => !allowed.size || allowed.has(passkey.id));
  }

  /**
   * True after Touch ID, false without it, undefined if the user cancelled. Like Apple's and Google's passkeys, Havril asks
   * every time, whatever the site prefers: a passkey picked in the page's own field has no other confirmation outside the page.
   */
  private async verify(reason: string) {
    try {
      return await this.verifier.verify(reason);
    } catch {
      return undefined;
    }
  }

  /**
   * The requesting frame's origin. Only secure pages get Havril's passkeys, and only frames with the same origin as every
   * page above them: Chromium's own WebAuthn handles embedded third-party frames, which their permissions policy governs.
   */
  private site(frame: WebFrameMain): Site | undefined {
    const { origin } = frame;
    if (!isTrustworthyOrigin(origin)) return undefined;
    for (let parent = frame.parent; parent; parent = parent.parent) if (parent.origin !== origin) return undefined;
    return { origin };
  }

  private async track(frame: WebFrameMain, token: string, work: (signal: AbortSignal) => Promise<PasskeyReply>) {
    const key = `${frameKey(frame)}|${String(token).slice(0, 64)}`;
    const controller = new AbortController();
    this.pending.get(key)?.abort();
    this.pending.set(key, controller);
    try {
      return await work(controller.signal);
    } finally {
      if (this.pending.get(key) === controller) this.pending.delete(key);
    }
  }

  private endConditional(frame: WebFrameMain | string, reply: PasskeyReply) {
    const key = typeof frame === 'string' ? frame : frameKey(frame);
    const waiting = this.conditional.get(key);
    if (!waiting) return;
    this.conditional.delete(key);
    waiting.resolve(reply);
  }

  /** A waiting sign-in ends when its frame shows another page, or its tab closes. */
  private watch(contents: WebContents) {
    if (this.watched.has(contents)) return;
    this.watched.add(contents);
    contents.on('did-frame-navigate', (_event, _url, _code, _status, _isMainFrame, processId, routingId) => this.endConditional(`${processId}:${routingId}`, aborted()));
    contents.once('destroyed', () => {
      for (const [key, waiting] of [...this.conditional]) if (waiting.contents === contents) this.endConditional(key, aborted());
    });
  }
}

const account = (passkey: StoredPasskey): PasskeyAccount => ({ credentialId: passkey.id, userName: passkey.userName, displayName: passkey.userDisplayName });
