import { safeStorage, systemPreferences } from 'electron';
import type { SecretCipher } from '../../db/vault';

/**
 * Seals secrets with a key that macOS keeps in the login keychain as “Havril Safe Storage”. Another app, or a copy of
 * the vault on another Mac, cannot open them without that key.
 */
export function keychainCipher(): SecretCipher {
  return {
    async encrypt(plain) {
      if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Havril can’t reach the macOS keychain, so it can’t save passwords or passkeys.');
      return safeStorage.encryptStringAsync(plain);
    },
    async decrypt(sealed) {
      return (await safeStorage.decryptStringAsync(sealed)).result;
    }
  };
}

/** Touch ID, where this Mac has it. */
export class UserVerifier {
  private verifiedAt = 0;

  get available() { return process.platform === 'darwin' && systemPreferences.canPromptTouchID(); }

  /**
   * Asks for Touch ID. macOS shows “Havril is trying to <reason>”. Resolves true once verified, false on a Mac without
   * Touch ID, and rejects if the user cancels.
   */
  async verify(reason: string) {
    if (!this.available) return false;
    await systemPreferences.promptTouchID(reason);
    return true;
  }

  /**
   * Like `verify`, but an earlier check of this kind from the last minute still counts, as when revealing several passwords.
   * Touch ID for a passkey doesn't count here.
   */
  async verifyRecently(reason: string) {
    if (this.available && Date.now() - this.verifiedAt < 60_000) return true;
    const verified = await this.verify(reason);
    if (verified) this.verifiedAt = Date.now();
    return verified;
  }
}
