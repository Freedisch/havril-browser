import { dialog, type BrowserWindow, type Session } from 'electron';

/** Lets the user choose among a security key's passkeys. See PASSKEYS.md. */
export function attachSecurityKeyPicker(spaceSession: Session, window: () => BrowserWindow) {
  spaceSession.on('select-webauthn-account', async (_event, details, callback) => {
    let selectedCredentialId: string | undefined;
    try {
      if (details.accounts.length === 1) {
        selectedCredentialId = details.accounts[0].credentialId;
      } else if (details.accounts.length > 1) {
        const labels = details.accounts.map((account, index) => account.displayName || account.name || `Passkey ${index + 1}`);
        const result = await dialog.showMessageBox(window(), {
          type: 'question',
          title: 'Choose a passkey',
          message: `Choose a passkey for ${details.relyingPartyId}`,
          detail: 'Havril receives only the selected credential identifier. Your private key remains in its authenticator.',
          buttons: [...labels, 'Cancel'],
          cancelId: labels.length,
          defaultId: 0,
          noLink: true
        });
        if (result.response < details.accounts.length) selectedCredentialId = details.accounts[result.response].credentialId;
      }
    } finally {
      callback(selectedCredentialId);
    }
  });
}
