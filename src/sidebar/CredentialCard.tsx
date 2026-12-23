import { displayOrigin, type CredentialAnswer, type CredentialImportSource, type CredentialPrompt } from '@shared/credentials';
import { Icon } from '../components/icons';

/** A question about a password or passkey, asked in the sidebar where pages can't draw. */
export function CredentialCard({ prompt }: { prompt: CredentialPrompt }) {
  const answer = (value: CredentialAnswer) => void window.northstar.respondCredentialPrompt(prompt.id, value);
  const site = displayOrigin(prompt.origin);
  const title = (text: string) => <div className="permission-title"><Icon name="key" /><span>{text}</span></div>;

  if (prompt.kind === 'save-password') {
    return <div className="permission-card credential-card" role="dialog" aria-label={prompt.update ? 'Update password' : 'Save password'}>
      {title(prompt.update ? 'Update saved password?' : 'Save password?')}
      <p>{site}{prompt.username && <> · <b>{prompt.username}</b></>}</p>
      <small>Havril keeps it on this Mac, sealed with your login keychain.</small>
      <div className="card-actions">
        {!prompt.update && <button onClick={() => answer({ action: 'never' })}>Never</button>}
        <button onClick={() => answer({ action: 'cancel' })}>Not now</button>
        <button className="allow" onClick={() => answer({ action: 'save' })}>{prompt.update ? 'Update' : 'Save'}</button>
      </div>
    </div>;
  }

  if (prompt.kind === 'create-passkey') {
    return <div className="permission-card credential-card" role="dialog" aria-label="Create a passkey">
      {title('Create a passkey?')}
      <p>{prompt.rpId}{prompt.userName && <> · <b>{prompt.userName}</b></>}</p>
      <small>{prompt.replaces ? 'This replaces the passkey Havril has for this account. ' : ''}Havril keeps it on this Mac, sealed with your login keychain.</small>
      <div className="card-actions">
        <button onClick={() => answer({ action: 'cancel' })}>Cancel</button>
        <button className="allow" onClick={() => answer({ action: 'create' })}>Create</button>
      </div>
      {prompt.securityKey && <button className="card-link" onClick={() => answer({ action: 'security-key' })}>Use a security key instead</button>}
    </div>;
  }

  if (prompt.kind === 'use-passkey') {
    return <div className="permission-card credential-card" role="dialog" aria-label="Sign in with a passkey">
      {title('Sign in with a passkey')}
      <p>{prompt.rpId === site ? site : `${site} · ${prompt.rpId}`}</p>
      <div className="card-accounts">
        {prompt.accounts.map((account) => <button key={account.credentialId} onClick={() => answer({ action: 'use', credentialId: account.credentialId })}>
          <span><strong>{account.userName || account.displayName || 'Passkey'}</strong>{account.displayName && account.displayName !== account.userName && <small>{account.displayName}</small>}</span>
          <Icon name="right" />
        </button>)}
      </div>
      <div className="card-actions">
        {prompt.securityKey && <button onClick={() => answer({ action: 'security-key' })}>Security key</button>}
        <button onClick={() => answer({ action: 'cancel' })}>Cancel</button>
      </div>
    </div>;
  }

  return <div className="permission-card credential-card" role="dialog" aria-label="Passkey already saved">
    {title('Passkey already saved')}
    <p>{prompt.rpId}</p>
    <small>Havril already has a passkey for this account. Use it to sign in.</small>
    <div className="card-actions"><button className="allow" onClick={() => answer({ action: 'cancel' })}>OK</button></div>
  </div>;
}

/** Havril's one-time offer to bring in passwords from the other browsers on this Mac, and keep doing it. */
export function ImportOfferCard({ sources }: { sources: CredentialImportSource[] }) {
  const browsers = [...new Set(sources.map((source) => source.browser))];
  const names = browsers.length === 1 ? browsers[0] : `${browsers.slice(0, -1).join(', ')} and ${browsers.at(-1)}`;
  const answer = (action: 'import' | 'choose' | 'dismiss') => void window.northstar.answerImportOffer(action);
  return <div className="permission-card credential-card" role="dialog" aria-label="Import passwords">
    <div className="permission-title"><Icon name="import" /><span>Import your passwords?</span></div>
    <p>From {names}</p>
    <small>Havril brings in new ones each time it opens. macOS asks first: choose Always Allow so it won’t ask again.</small>
    <div className="card-actions">
      <button onClick={() => answer('dismiss')}>Not now</button>
      <button onClick={() => answer('choose')}>Choose…</button>
      <button className="allow" onClick={() => answer('import')}>Import</button>
    </div>
  </div>;
}
