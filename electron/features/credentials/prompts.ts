import { randomUUID } from 'node:crypto';
import type { WebContents } from 'electron';
import type { CredentialAnswer, CredentialPrompt } from '../../../shared/credentials';

type Distribute<T> = T extends unknown ? Omit<T, 'id'> : never;
export type PromptRequest = Distribute<CredentialPrompt>;

interface Active { prompt: CredentialPrompt; finish(answer: CredentialAnswer): void }

const CANCEL: CredentialAnswer = { action: 'cancel' };

/**
 * Questions about passwords and passkeys, shown in Havril's sidebar where a page cannot draw. One shows at a time: a new
 * question cancels the one before, and closing the tab that asked cancels its question.
 */
export class CredentialPrompts {
  private active?: Active;

  constructor(private readonly changed: () => void) {}

  get current() { return this.active?.prompt; }

  /**
   * `owner` is the tab that asked. A passkey question also ends when the tab navigates, since the page that asked is
   * gone; an offer to save a password outlives the navigation that usually follows signing in.
   */
  ask(request: PromptRequest, owner: WebContents, signal?: AbortSignal): Promise<CredentialAnswer> {
    this.cancel();
    if (signal?.aborted || owner.isDestroyed()) return Promise.resolve(CANCEL);
    return new Promise((resolve) => {
      const prompt = { ...request, id: randomUUID() } as CredentialPrompt;
      const endsOnNavigation = prompt.kind !== 'save-password';
      const end = () => this.cancel(prompt.id);
      const finish = (answer: CredentialAnswer) => {
        owner.off('destroyed', end);
        if (endsOnNavigation) owner.off('did-navigate', end);
        signal?.removeEventListener('abort', end);
        resolve(answer);
      };
      owner.once('destroyed', end);
      if (endsOnNavigation) owner.once('did-navigate', end);
      signal?.addEventListener('abort', end, { once: true });
      this.active = { prompt, finish };
      this.changed();
    });
  }

  /** The user's answer, from the sidebar. Answers that don't fit the question count as cancel. */
  respond(id: string, answer: CredentialAnswer) {
    const prompt = this.active?.prompt;
    if (!prompt || prompt.id !== id) return;
    const allowed: Record<CredentialPrompt['kind'], string[]> = {
      'save-password': ['save', 'never', 'cancel'],
      'create-passkey': ['create', 'security-key', 'cancel'],
      'use-passkey': ['use', 'security-key', 'cancel'],
      'passkey-exists': ['cancel']
    };
    const action = answer && typeof answer === 'object' ? answer.action : undefined;
    let valid = typeof action === 'string' && allowed[prompt.kind].includes(action);
    if (valid && answer.action === 'use') {
      valid = prompt.kind === 'use-passkey' && prompt.accounts.some((account) => account.credentialId === answer.credentialId);
    }
    this.end(valid ? answer : CANCEL);
  }

  /** Cancels the question showing, or only the one with this id. */
  cancel(id?: string) {
    if (!this.active || (id && this.active.prompt.id !== id)) return;
    this.end(CANCEL);
  }

  private end(answer: CredentialAnswer) {
    const active = this.active;
    if (!active) return;
    this.active = undefined;
    active.finish(answer);
    this.changed();
  }
}
