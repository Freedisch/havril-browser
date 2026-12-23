import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { displayOrigin, type CredentialImportSource, type CredentialList, type SavedLogin, type SavedPasskey } from '@shared/credentials';
import { Icon } from '../components/icons';
import { formatWhen } from './format';

type Entry =
  | { kind: 'login'; key: string; site: string; name: string; login: SavedLogin }
  | { kind: 'passkey'; key: string; site: string; name: string; passkey: SavedPasskey };

/** Electron prefixes errors from the main process with the channel's name. */
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
const sourceLabel = (source: string) => source === 'saved' ? 'Saved in Havril' : `Imported from ${source}`;
const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** Saved passwords and passkeys: find, reveal, copy, edit, delete and import them. */
export function PasswordsPanel({ onClose }: { onClose(): void }) {
  const [list, setList] = useState<CredentialList | null>(null);
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [sources, setSources] = useState<CredentialImportSource[] | null>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const [message, setMessage] = useState('');

  const load = useCallback(() => {
    void window.northstar.listCredentials().then(setList, (error) => setMessage(reason(error)));
  }, []);
  useEffect(() => { load(); return window.northstar.onCredentialsChanged(load); }, [load]);
  const showImport = useCallback(() => {
    void window.northstar.credentialImportSources().then(setSources, () => setSources([]));
  }, []);
  const empty = list !== null && list.logins.length === 0 && list.passkeys.length === 0;
  useEffect(() => { if (empty && sources === null) showImport(); }, [empty]);

  const entries = useMemo(() => {
    if (!list) return [];
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const all: Entry[] = [
      ...list.logins.map((login): Entry => ({ kind: 'login', key: `login:${login.id}`, site: displayOrigin(login.origin), name: login.username, login })),
      ...list.passkeys.map((passkey): Entry => ({ kind: 'passkey', key: `passkey:${passkey.id}`, site: passkey.rpId, name: passkey.userName || passkey.userDisplayName || '', passkey }))
    ];
    return all.filter((entry) => words.every((word) => `${entry.site} ${entry.name}`.toLowerCase().includes(word)))
      .sort((a, b) => a.site.localeCompare(b.site) || a.name.localeCompare(b.name) || a.kind.localeCompare(b.kind));
  }, [list, query]);

  const runImport = async (sourceId?: string) => {
    setImporting(sourceId ?? 'file');
    setMessage('');
    try {
      const result = await window.northstar.importCredentials(sourceId);
      if (result.canceled) return;
      const added = [result.passwords && plural(result.passwords, 'password'), result.passkeys && plural(result.passkeys, 'passkey')].filter(Boolean).join(' and ');
      const already = result.unchanged ? ` ${plural(result.unchanged, 'entry', 'entries')} ${result.unchanged === 1 ? 'was' : 'were'} already saved.` : '';
      const skipped = result.skipped ? ` ${result.skipped} couldn’t be used.` : '';
      setMessage(`${added ? `Imported ${added}.` : 'Nothing new to import.'}${already}${skipped}`);
      setSources(null);
    } catch (error) {
      setMessage(reason(error));
    } finally {
      setImporting(null);
    }
  };

  return <section className="sidebar-panel passwords-panel">
    <div className="panel-heading"><h2>Passwords</h2><button className="icon-button small" title="Close passwords" onClick={onClose}><Icon name="close" /></button></div>
    <p className="panel-description">Kept on this Mac and sealed with your login keychain.{list?.touchId ? ' Touch ID guards revealing them.' : ''}</p>
    <div className="passwords-tools">
      <label><Icon name="search" /><input type="search" placeholder="Search" aria-label="Search passwords and passkeys" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
      <button className={`icon-button small ${sources ? 'selected' : ''}`} title="Import passwords and passkeys" aria-expanded={Boolean(sources)} onClick={() => sources ? setSources(null) : showImport()}><Icon name="import" /></button>
      <button className="icon-button small" title="Password settings" onClick={() => window.northstar.openSettings()}><Icon name="gear" /></button>
    </div>
    {message && <p className="passwords-message" role="status">{message}</p>}
    {sources && <div className="import-sources">
      <h3>Import</h3>
      {sources.map((source) => <button key={source.id} className="panel-row" disabled={importing !== null} onClick={() => runImport(source.id)}>
        <Icon name="import" /><span><strong>{source.browser}</strong><small>{source.profile}</small></span><em>{importing === source.id ? 'Importing…' : 'Import'}</em>
      </button>)}
      <button className="panel-row" disabled={importing !== null} onClick={() => runImport()}>
        <Icon name="folder" /><span><strong>From a file…</strong><small>CSV, Bitwarden JSON, .passkey or CXF</small></span><em>{importing === 'file' ? 'Importing…' : 'Choose'}</em>
      </button>
      <small>macOS asks before Havril can read another browser’s passwords. To import new ones each time Havril opens, turn that on in <button className="inline-link" onClick={() => window.northstar.openSettings()}>Settings</button>. Safari and the Passwords app export passwords as CSV from File › Export. Passkeys in iCloud Keychain or Google Password Manager can’t be exported to a file, so Havril can’t import them.</small>
    </div>}
    <div className="panel-list">
      {entries.map((entry) => <CredentialRow key={entry.key} entry={entry} open={open === entry.key} onToggle={() => setOpen(open === entry.key ? null : entry.key)} onMessage={setMessage} />)}
      {list && !entries.length && <div className="panel-empty"><Icon name="key" size={27} /><span>{query ? 'Nothing matches.' : 'Passwords and passkeys you save or import will appear here.'}</span></div>}
    </div>
  </section>;
}

function CredentialRow({ entry, open, onToggle, onMessage }: { entry: Entry; open: boolean; onToggle(): void; onMessage(text: string): void }) {
  return <div className={`credential-entry ${open ? 'open' : ''}`}>
    <button className="panel-row" aria-expanded={open} onClick={onToggle}>
      <Icon name="key" /><span><strong>{entry.site}</strong><small>{entry.name || 'No username'}</small></span>{entry.kind === 'passkey' && <i className="tag">Passkey</i>}
    </button>
    {open && (entry.kind === 'login' ? <LoginDetails login={entry.login} onMessage={onMessage} /> : <PasskeyDetails passkey={entry.passkey} />)}
  </div>;
}

function LoginDetails({ login, onMessage }: { login: SavedLogin; onMessage(text: string): void }) {
  const [password, setPassword] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState<'username' | 'password' | null>(null);
  const copy = async (field: 'username' | 'password') => {
    if (!await window.northstar.copyCredential(login.id, field)) return;
    setCopied(field);
    setTimeout(() => setCopied(null), 1500);
  };
  const reveal = async () => {
    if (password !== null) { setPassword(null); return; }
    try { setPassword(await window.northstar.revealPassword(login.id)); } catch (error) { onMessage(reason(error)); }
  };
  const remove = () => {
    if (confirm(`Delete the password for ${login.username || 'this account'} on ${displayOrigin(login.origin)}?`)) void window.northstar.deleteLogin(login.id);
  };
  if (editing) return <EditLogin login={login} onDone={() => { setEditing(false); setPassword(null); }} />;
  return <div className="credential-details">
    <dl>
      <div><dt>Username</dt><dd>{login.username || '—'}</dd>
        {login.username && <button className="icon-button small" title={copied === 'username' ? 'Copied' : 'Copy username'} onClick={() => copy('username')}><Icon name={copied === 'username' ? 'check' : 'copy'} /></button>}
      </div>
      <div><dt>Password</dt><dd className={password === null ? 'concealed' : 'revealed'}>{password ?? '••••••••••'}</dd>
        <button className={`icon-button small ${password !== null ? 'selected' : ''}`} title={password === null ? 'Show password' : 'Hide password'} aria-pressed={password !== null} onClick={reveal}><Icon name="eye" /></button>
        <button className="icon-button small" title={copied === 'password' ? 'Copied' : 'Copy password'} onClick={() => copy('password')}><Icon name={copied === 'password' ? 'check' : 'copy'} /></button>
      </div>
      <div><dt>Website</dt><dd>{login.origin}</dd></div>
    </dl>
    <small>{sourceLabel(login.source)} · Changed {formatWhen(login.updatedAt)}{login.lastUsedAt ? ` · Used ${formatWhen(login.lastUsedAt)}` : ''}</small>
    <div className="detail-actions">
      <button onClick={() => window.northstar.createTab(login.origin)}>Open site</button>
      <button onClick={() => setEditing(true)}>Edit</button>
      <button className="danger" onClick={remove}>Delete</button>
    </div>
  </div>;
}

function EditLogin({ login, onDone }: { login: SavedLogin; onDone(): void }) {
  const [username, setUsername] = useState(login.username);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await window.northstar.updateLogin(login.id, { username, password: password || undefined });
      onDone();
    } catch (failure) {
      setError(reason(failure));
      setSaving(false);
    }
  };
  return <form className="credential-details editing" onSubmit={save}>
    <label>Username<input value={username} autoComplete="off" spellCheck={false} onChange={(event) => setUsername(event.target.value)} /></label>
    <label>New password<input type="password" value={password} autoComplete="new-password" placeholder="Unchanged" onChange={(event) => setPassword(event.target.value)} /></label>
    {error && <span role="alert">{error}</span>}
    <div className="detail-actions">
      <button type="button" disabled={saving} onClick={onDone}>Cancel</button>
      <button type="submit" className="primary" disabled={saving}>Save</button>
    </div>
  </form>;
}

function PasskeyDetails({ passkey }: { passkey: SavedPasskey }) {
  const remove = () => {
    if (confirm(`Delete the passkey for ${passkey.userName || 'this account'} on ${passkey.rpId}? You won’t be able to sign in with it again; make sure the site has another way in.`)) {
      void window.northstar.deletePasskey(passkey.id);
    }
  };
  return <div className="credential-details">
    <dl>
      <div><dt>Account</dt><dd>{passkey.userName || '—'}</dd></div>
      {passkey.userDisplayName && passkey.userDisplayName !== passkey.userName && <div><dt>Name</dt><dd>{passkey.userDisplayName}</dd></div>}
      <div><dt>Site</dt><dd>{passkey.rpName ? `${passkey.rpName} · ${passkey.rpId}` : passkey.rpId}</dd></div>
    </dl>
    <small>{sourceLabel(passkey.source)} · Created {formatWhen(passkey.createdAt)}{passkey.lastUsedAt ? ` · Used ${formatWhen(passkey.lastUsedAt)}` : ''}</small>
    <div className="detail-actions">
      <button onClick={() => window.northstar.createTab(`https://${passkey.rpId}`)}>Open site</button>
      <button className="danger" onClick={remove}>Delete</button>
    </div>
  </div>;
}
