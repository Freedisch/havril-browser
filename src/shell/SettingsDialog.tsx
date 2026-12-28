import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { describeBrowserImport, displayOrigin, type CredentialSettings, type CredentialSettingsView } from '@shared/credentials';
import type { SavedMediaPermission } from '@shared/types';
import { Icon } from '../components/icons';

/** Electron prefixes errors from the main process with the channel's name. */
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');

const when = (at: number) => {
  const date = new Date(at);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString() ? `today at ${time}` : `${date.toLocaleDateString([], { month: 'short', day: 'numeric' })} at ${time}`;
};

interface Props {
  adBlockEnabled: boolean;
  miniPlayerEnabled: boolean;
  onToggleMiniPlayer(): void;
  onManagePasswords(): void;
  onClose(): void;
}

/** Havril's settings, opened with ⌘, the gear at the bottom of the sidebar, or Settings in the new-tab palette. */
export function SettingsDialog({ adBlockEnabled, miniPlayerEnabled, onToggleMiniPlayer, onManagePasswords, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [view, setView] = useState<CredentialSettingsView | null>(null);
  const [media, setMedia] = useState<SavedMediaPermission[]>([]);
  const [mediaError, setMediaError] = useState('');
  const [importing, setImporting] = useState(false);
  const [message, setMessage] = useState('');

  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  const load = useCallback(() => { void window.northstar.credentialSettings().then(setView, (error) => setMessage(reason(error))); }, []);
  useEffect(() => { load(); return window.northstar.onCredentialsChanged(load); }, [load]);
  useEffect(() => {
    void window.northstar.mediaPermissions().then(setMedia, error => setMediaError(reason(error)));
  }, []);

  const removeMedia = async ({ origin, device }: SavedMediaPermission) => {
    try {
      setMedia(await window.northstar.removeMediaPermission(origin, device));
      setMediaError('');
    } catch (error) { setMediaError(reason(error)); }
  };

  const change = async (changes: Partial<CredentialSettings>) => {
    try { setView(await window.northstar.updateCredentialSettings(changes)); } catch (error) { setMessage(reason(error)); }
  };
  const importNow = async () => {
    setImporting(true);
    setMessage('');
    try {
      setMessage(describeBrowserImport(await window.northstar.importFromBrowsers()));
      load();
    } catch (error) {
      setMessage(reason(error));
    } finally {
      setImporting(false);
    }
  };

  const settings = view?.settings;
  const chosen = new Set(settings?.importFrom);
  const last = view?.lastImport;

  return <dialog ref={dialog} className="settings-dialog" aria-labelledby="settings-title" onCancel={(event) => { event.preventDefault(); onClose(); }}>
    <header>
      <h2 id="settings-title">Settings</h2>
      <button type="button" className="icon-button" aria-label="Close settings" onClick={onClose}><Icon name="close" /></button>
    </header>
    <div className="settings-body">
      <section aria-labelledby="settings-general">
        <h3 id="settings-general">General</h3>
        <Toggle label="Block ads and trackers" checked={adBlockEnabled} onChange={enabled => void window.northstar.setAdBlockEnabled(enabled)}
          detail="Ghostery filters requests locally in every Space. Use the toolbar shield to pause on one site. Reload open pages to apply all changes." />
        <Toggle label="Automatic mini-player" checked={miniPlayerEnabled} onChange={onToggleMiniPlayer}
          detail="Keep videos and active Google Meet calls in a small window when you switch tabs." />
      </section>

      <section aria-labelledby="settings-media">
        <h3 id="settings-media">Camera and microphone</h3>
        {media.length > 0 && <div className="settings-never">
          {media.map(entry => {
            const label = entry.device === 'audio' ? 'Microphone' : 'Camera';
            return <div key={entry.origin + entry.device}>
              <span className="media-site"><strong>{entry.origin}</strong><small>{label}</small></span>
              <button type="button" aria-label={`Remove ${label.toLowerCase()} access for ${entry.origin}`} onClick={() => void removeMedia(entry)}>Remove</button>
            </div>;
          })}
        </div>}
        <p className="settings-note" role="status">{mediaError || (media.length
          ? 'Remove a permission to ask again in this Space. Reload the tab to stop an active stream.'
          : 'No sites have saved camera or microphone access in this Space.')}</p>
      </section>

      {settings && view && <>
        <section aria-labelledby="settings-passwords">
          <h3 id="settings-passwords">Passwords</h3>
          <Toggle label="Fill passwords in sign-in fields" checked={settings.autofill} onChange={(autofill) => change({ autofill })}
            detail="Lists your saved passwords under the field. Passkeys a site asks for still show." />
          <Toggle label="Offer to save passwords" checked={settings.offerToSave} onChange={(offerToSave) => change({ offerToSave })}
            detail="After you sign in, the sidebar asks whether to save the password." />
          <Toggle label="Ask for Touch ID to show or copy a password" checked={view.touchId && settings.confirmReveal} disabled={!view.touchId}
            onChange={(confirmReveal) => change({ confirmReveal })} detail={view.touchId ? undefined : 'This Mac doesn’t have Touch ID.'} />
          <button type="button" className="settings-link" onClick={onManagePasswords}><Icon name="key" />Manage saved passwords and passkeys</button>
        </section>

        <section aria-labelledby="settings-import">
          <h3 id="settings-import">Import from other browsers</h3>
          <Toggle label="Import new passwords each time Havril opens" checked={view.automaticImport && settings.autoImport} disabled={!view.automaticImport}
            onChange={async (autoImport) => {
              // Turned on with nothing chosen means every profile; and it starts now rather than at the next launch.
              await change({ autoImport, importOffered: true, ...(autoImport && !settings.importFrom.length ? { importFrom: view.sources.map((source) => source.id) } : {}) });
              if (autoImport) await importNow();
            }}
            detail={view.automaticImport ? 'From the profiles checked below.' : 'This build of Havril can’t import on its own: its keychain module is missing.'} />
          {view.sources.length > 0
            ? <div className="settings-sources" role="group" aria-label="Browser profiles to import from">
              {view.sources.map((source) => <label key={source.id} className="settings-check">
                <input type="checkbox" checked={chosen.has(source.id)}
                  onChange={(event) => change({ importFrom: event.target.checked ? [...settings.importFrom, source.id] : settings.importFrom.filter((id) => id !== source.id) })} />
                <span><strong>{source.browser}</strong><small>{source.profile}</small></span>
              </label>)}
            </div>
            : <p className="settings-note">No other browser on this Mac has saved passwords.</p>}
          <div className="settings-action">
            <span role="status">{message || (last ? `Last import ${when(last.at)}: ${describeBrowserImport(last)}` : '')}</span>
            <button type="button" disabled={importing || !view.sources.some((source) => chosen.has(source.id))} onClick={importNow}>{importing ? 'Importing…' : 'Import now'}</button>
          </div>
          <p className="settings-note">
            macOS asks before Havril reads each browser’s passwords. Choose <b>Always Allow</b> so it doesn’t ask again; that trusts Havril only.
            {' '}Passkeys can’t be imported this way: the ones in iCloud Keychain and Google Password Manager stay there.
          </p>
        </section>

        {view.neverSave.length > 0 && <section aria-labelledby="settings-never">
          <h3 id="settings-never">Never offer to save on</h3>
          <div className="settings-never">
            {view.neverSave.map((origin) => <div key={origin}>
              <span>{displayOrigin(origin)}</span>
              <button type="button" onClick={() => void window.northstar.allowSaving(origin).then(load)}>Remove</button>
            </div>)}
          </div>
        </section>}
      </>}
    </div>
  </dialog>;
}

function Toggle({ label, detail, checked, disabled, onChange }: { label: string; detail?: ReactNode; checked: boolean; disabled?: boolean; onChange(checked: boolean): void }) {
  return <label className={`settings-toggle ${disabled ? 'disabled' : ''}`}>
    <span><strong>{label}</strong>{detail && <small>{detail}</small>}</span>
    <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} />
  </label>;
}
