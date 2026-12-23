import type { WebContents, WebFrameMain } from 'electron';
import { displayOrigin, siteOf, webOrigin, type CredentialSettings, type PasskeyAccount } from '../../../shared/credentials';
import type { CredentialVault } from '../../db/vault';
import type { PasskeyAuthenticator } from './passkeys';
import type { CredentialPrompts } from './prompts';

/** What the menu under a sign-in field lists. Passwords stay in the main process until the user picks one. */
export interface AutofillSuggestions {
  logins: Array<{ id: string; username: string; site: string; exact: boolean }>;
  passkeys: PasskeyAccount[];
}

const limit = (value: unknown, length: number) => typeof value === 'string' && value.length <= length ? value : undefined;

/**
 * Filling saved passwords into pages and offering to save the ones people type. The frame's origin always comes from
 * the main process, never from the page.
 */
export class PasswordAutofill {
  /** The username from the first step of a sign-in that asks for it on its own page, per tab. */
  private readonly usernames = new Map<number, { site: string; username: string; at: number }>();

  constructor(
    private readonly vault: CredentialVault,
    private readonly prompts: CredentialPrompts,
    private readonly passkeys: PasskeyAuthenticator,
    private readonly settings: () => CredentialSettings,
    private readonly changed: () => void
  ) {}

  suggestions(frame: WebFrameMain): AutofillSuggestions {
    const origin = webOrigin(frame.origin);
    if (!origin || origin !== frame.origin) return { logins: [], passkeys: [] };
    return {
      // Passkeys a page is waiting for still show when password filling is off: the page asked for them.
      logins: !this.settings().autofill ? [] : this.vault.loginsFor(origin).slice(0, 12).map((login) => ({
        id: login.id, username: login.username, site: displayOrigin(login.origin), exact: login.match === 'exact'
      })),
      passkeys: this.passkeys.conditionalAccounts(frame)
    };
  }

  /** The username and password the user picked, if they belong to this frame's site. */
  async fill(frame: WebFrameMain, id: unknown) {
    if (typeof id !== 'string' || !this.settings().autofill) return undefined;
    const match = this.vault.loginsFor(frame.origin).find((login) => login.id === id);
    if (!match) return undefined;
    this.vault.recordLoginUse(id);
    this.changed();
    return { username: match.username, password: await this.vault.password(id) };
  }

  rememberUsername(contents: WebContents, frame: WebFrameMain, username: unknown) {
    const name = limit(username, 256)?.trim();
    const origin = webOrigin(frame.origin);
    if (!name || !origin) return;
    if (!this.usernames.has(contents.id)) contents.once('destroyed', () => this.usernames.delete(contents.id));
    this.usernames.set(contents.id, { site: siteOf(new URL(origin).hostname), username: name, at: Date.now() });
  }

  /** A sign-in form was sent and went away. Offers to save the password, or to update a saved one that changed. */
  async submitted(contents: WebContents, frame: WebFrameMain, username: unknown, password: unknown) {
    const origin = webOrigin(frame.origin);
    const secret = limit(password, 1024);
    let name = limit(username, 256)?.trim() ?? '';
    if (!origin || origin !== frame.origin || !secret || !this.settings().offerToSave || this.vault.isNeverSave(origin)) return;
    if (!name) {
      const remembered = this.usernames.get(contents.id);
      if (remembered && remembered.site === siteOf(new URL(origin).hostname) && Date.now() - remembered.at < 10 * 60_000) name = remembered.username;
    }
    const existing = this.vault.findLogin(origin, name);
    if (existing && await this.vault.password(existing.id).then((saved) => saved === secret, () => false)) {
      this.vault.recordLoginUse(existing.id);
      this.changed();
      return;
    }
    const answer = await this.prompts.ask({ kind: 'save-password', origin, username: name, update: Boolean(existing) }, contents);
    if (answer.action === 'save') {
      await this.vault.saveLogin({ origin, username: name, password: secret, source: 'saved' });
      this.changed();
    } else if (answer.action === 'never') {
      this.vault.neverSave(origin);
      this.changed();
    }
  }
}
