import { join } from 'node:path';

/** electron/native/keychain.c, built by scripts/build-native.mjs. */
interface KeychainModule {
  /** Null when the keychain has no such item. Rejects with `code` 'canceled', 'denied', 'locked' or 'failed'. */
  readPassword(service: string, account: string | null): Promise<string | null>;
}

export interface KeychainError extends Error { code?: string }

let loaded: KeychainModule | null | undefined;

/**
 * Havril's own keychain reader, if it was built. With it, macOS names Havril when it asks for another browser's key, so
 * "Always Allow" trusts Havril alone rather than a tool every program can run.
 */
export function nativeKeychain(): KeychainModule | undefined {
  if (loaded === undefined) {
    loaded = null;
    if (process.platform === 'darwin') {
      try {
        loaded = require(join(__dirname, '../../../native/keychain.node')) as KeychainModule;
      } catch (error) {
        console.warn('Havril’s keychain module is missing; browser imports will use Apple’s security tool', error);
      }
    }
  }
  return loaded ?? undefined;
}
