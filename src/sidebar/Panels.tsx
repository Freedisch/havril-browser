import type { BrowserState, PermissionRequest } from '@shared/types';
import { Favicon } from '../components/Favicon';
import { Icon } from '../components/icons';
import { formatBytes, formatWhen } from './format';

interface PanelProps { state: BrowserState; onClose(): void }

export function HistoryPanel({ state, onClose }: PanelProps) {
  return <section className="sidebar-panel">
    <div className="panel-heading"><h2>History</h2><button className="icon-button small" title="Close history" onClick={onClose}><Icon name="close" /></button></div>
    <p className="panel-description">Recently visited pages stay on this device.</p>
    <div className="panel-list">
      {state.history.map((entry) => <button className="panel-row history-row" key={entry.id} onClick={() => window.northstar.createTab(entry.url)}>
        <Icon name="globe" /><span><strong>{entry.title || entry.url}</strong><small>{entry.url.replace(/^https?:\/\//, '')}</small></span><time>{formatWhen(entry.visitedAt)}</time>
      </button>)}
      {state.history.length === 0 && <div className="panel-empty"><Icon name="clock" size={27} /><span>Your browsing history will appear here.</span></div>}
    </div>
  </section>;
}

export function DownloadsPanel({ state, onClose }: PanelProps) {
  return <section className="sidebar-panel">
    <div className="panel-heading"><h2>Downloads</h2><button className="icon-button small" title="Close downloads" onClick={onClose}><Icon name="close" /></button></div>
    <p className="panel-description">Files save to your system Downloads folder.</p>
    <div className="panel-list">
      {state.downloads.map((download) => {
        const percent = download.totalBytes > 0 ? Math.min(100, (download.receivedBytes / download.totalBytes) * 100) : 0;
        return <button className={`panel-row download-row ${download.state}`} key={download.id} disabled={!download.path || download.state !== 'completed'} onClick={() => download.path && window.northstar.revealDownload(download.path)}>
          <span className="download-icon"><Icon name={download.state === 'completed' ? 'check' : 'download'} /></span>
          <span><strong>{download.filename}</strong><small>{download.state === 'progressing' ? `${formatBytes(download.receivedBytes)} of ${formatBytes(download.totalBytes)}` : `${download.state} · ${formatBytes(download.totalBytes)}`}</small>{download.state === 'progressing' && <i><b style={{ width: `${percent}%` }} /></i>}</span>
        </button>;
      })}
      {state.downloads.length === 0 && <div className="panel-empty"><Icon name="download" size={27} /><span>Your downloads will appear here.</span></div>}
    </div>
  </section>;
}

export function ArchivePanel({ state, onClose }: PanelProps) {
  return <section className="sidebar-panel">
    <div className="panel-heading"><h2>Archive</h2><button className="icon-button small" title="Close archive" onClick={onClose}><Icon name="close" /></button></div>
    <p className="panel-description">Archived tabs stay local and can be restored anytime. Tabs unused for 12 hours move here, except pinned tabs, favorites and tabs in folders.</p>
    <div className="panel-list">
      {state.archivedTabs.map((tab) => <button className="panel-row archive-row" key={tab.id} onClick={() => window.northstar.restoreTab(tab.id)}>
        <Favicon src={tab.favicon} fallback="archive" /><span><strong>{tab.title || tab.url}</strong><small>{state.spaces.find((space) => space.id === tab.spaceId)?.name ?? 'Space'} · {formatWhen(tab.lastActiveAt)}</small></span><em>Restore</em>
      </button>)}
      {state.archivedTabs.length === 0 && <div className="panel-empty"><Icon name="archive" size={27} /><span>Archived tabs will appear here.</span></div>}
    </div>
  </section>;
}

export function permissionQuestion({ permission, mediaTypes }: PermissionRequest) {
  switch (permission) {
    case 'media':
      if (mediaTypes?.length === 1) return mediaTypes[0] === 'audio' ? 'Use your microphone?' : 'Use your camera?';
      return 'Use your camera and microphone?';
    case 'clipboard-read': return 'Allow clipboard access?';
    case 'geolocation': return 'Share your location?';
    case 'geolocation-approximate': return 'Share your approximate location?';
    default: return `Allow ${permission.replaceAll('-', ' ')}?`;
  }
}

export function PermissionCard({ request }: { request: PermissionRequest }) {
  return <div className="permission-card">
    <div className="permission-title"><Icon name="shield" /><span>{permissionQuestion(request)}</span></div>
    <p title={request.origin} className={request.forPage ? 'media-origin' : undefined}>{request.origin}</p>
    <small>{request.forPage ? 'Always allow remembers this site in this Space. You can change it in Settings.' : 'This permission applies to this request only.'}</small>
    <div><PermissionActions request={request} /></div>
  </div>;
}

export function PermissionActions({ request }: { request: PermissionRequest }) {
  const { id, forPage } = request;
  return <>
    <button onClick={() => window.northstar.respondPermission(id, false)}>Deny</button>
    <button className="allow" onClick={() => window.northstar.respondPermission(id, true)}>{forPage ? 'Allow for page' : 'Allow once'}</button>
    {forPage && <button className="always-allow" onClick={() => window.northstar.respondPermission(id, 'always')}>Always allow</button>}
  </>;
}
