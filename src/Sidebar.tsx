import { DragEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SidebarRequest, SidebarUi } from '../electron/sidebar-peek';
import { spaceGlyphs, spaceVariables } from '../electron/space-look';
import { defaultTheme } from '../electron/space-theme';
import { GlyphMark } from './Blocks';
import { ContextMenu, useContextMenu, type MenuItem } from './ContextMenu';
import { Favicon } from './Favicon';
import { Icon } from './icons';
import { useSidebarMotion } from './motion';
import { useSpaceSwipe } from './spaceSwipe';
import type { BrowserState, BrowserTab, Folder, Space } from './types';

const TAB_DRAG_TYPE = 'application/x-northstar-tab';

function formatWhen(timestamp: number) {
  const date = new Date(timestamp);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return date.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

function formatBytes(bytes: number) {
  if (!bytes) return 'Unknown size';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}

function beginTabDrag(event: DragEvent, tabId: string) {
  event.dataTransfer.effectAllowed = 'move';
  event.dataTransfer.setData(TAB_DRAG_TYPE, tabId);
  event.dataTransfer.setData('text/plain', tabId);
}

function draggedTab(event: DragEvent) {
  return event.dataTransfer.getData(TAB_DRAG_TYPE) || event.dataTransfer.getData('text/plain');
}

interface TabRowProps {
  tab: BrowserTab;
  active: boolean;
  split?: boolean;
  folderId?: string | null;
  targetPinned?: boolean;
  onOrganize(tabId: string, folderId: string | null, beforeTabId?: string, favorite?: boolean, pinned?: boolean): void;
}

function tabActions(tab: BrowserTab): MenuItem[] {
  return [
    { icon: 'split', label: 'Open in split', run: () => void window.northstar.openSplit(tab.id) },
    { icon: 'star', label: tab.favorite ? 'Remove favorite' : 'Add to favorites', run: () => void window.northstar.toggleFavorite(tab.id) },
    { icon: 'pin', label: tab.pinned ? 'Unpin tab' : 'Pin tab', run: () => void window.northstar.togglePin(tab.id) },
    'separator',
    { icon: 'archive', label: 'Archive tab', run: () => void window.northstar.archiveTab(tab.id) },
    { icon: 'trash', label: 'Close permanently', danger: true, run: () => void window.northstar.closeTab(tab.id) }
  ];
}

/** Marks an element while a tab is dragged over it, so CSS can show where the tab will land. */
function useDropMark() {
  const [over, setOver] = useState(false);
  return {
    'data-drop': over || undefined,
    onDragOver: (event: DragEvent) => { event.preventDefault(); event.stopPropagation(); event.dataTransfer.dropEffect = 'move'; setOver(true); },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false); },
    onDropCapture: () => setOver(false)
  };
}

function TabRow({ tab, active, split = false, folderId = null, targetPinned, onOrganize }: TabRowProps) {
  const menu = useContextMenu();
  const dropMark = useDropMark();
  return <div
    className={`tab-row ${active ? 'active' : ''} ${split ? 'in-split' : ''}`}
    data-motion={tab.id}
    role="button"
    tabIndex={0}
    aria-current={active || undefined}
    draggable
    onDragStart={(event) => beginTabDrag(event, tab.id)}
    {...dropMark}
    onDrop={(event) => { event.preventDefault(); event.stopPropagation(); const id = draggedTab(event); if (id && id !== tab.id) onOrganize(id, folderId, tab.id, false, targetPinned); }}
    onClick={() => window.northstar.selectTab(tab.id)}
    onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); void window.northstar.selectTab(tab.id); } }}
    onContextMenu={menu.onContextMenu}
  >
    {active && <i className="tab-block" />}
    <Favicon src={tab.favicon} />
    <span className="tab-title">{tab.title || 'New Tab'}</span>
    <button className="tab-actions" title="Tab actions" aria-haspopup="menu" {...menu.button}><Icon name="more" /></button>
    {menu.anchor && <ContextMenu anchor={menu.anchor} label={tab.title || 'New Tab'} items={tabActions(tab)} onClose={menu.close} />}
  </div>;
}

function FavoriteTile({ tab, active, split, onOrganize }: { tab: BrowserTab; active: boolean; split: boolean; onOrganize: TabRowProps['onOrganize'] }) {
  const menu = useContextMenu();
  const dropMark = useDropMark();
  return <div
    className={`favorite-tile ${active ? 'active' : ''} ${split ? 'in-split' : ''}`}
    title={tab.title}
    role="button"
    tabIndex={0}
    aria-current={active || undefined}
    draggable
    onDragStart={(event) => beginTabDrag(event, tab.id)}
    {...dropMark}
    onDrop={(event) => { event.preventDefault(); event.stopPropagation(); const id = draggedTab(event); if (id && id !== tab.id) onOrganize(id, null, tab.id, true); }}
    onClick={() => window.northstar.selectTab(tab.id)}
    onKeyDown={(event) => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); void window.northstar.selectTab(tab.id); } }}
    onContextMenu={menu.onContextMenu}
  >
    {active && <i className="tab-block" />}
    <Favicon src={tab.favicon} size={20} />
    <span className="tab-title">{tab.title || 'New Tab'}</span>
    <button className="tab-actions" title="Tab actions" aria-haspopup="menu" {...menu.button}><Icon name="more" /></button>
    {menu.anchor && <ContextMenu anchor={menu.anchor} label={tab.title || 'New Tab'} items={tabActions(tab)} onClose={menu.close} />}
  </div>;
}

interface FolderGroupProps {
  folder: Folder;
  folders: Folder[];
  tabs: BrowserTab[];
  focusedTabId?: string;
  splitTabId?: string;
  openFolders: Record<string, boolean>;
  onToggle(id: string): void;
  onOrganize: TabRowProps['onOrganize'];
  onRename(folder: Folder): void;
  onDelete(folder: Folder): void;
  onCreateChild(folder: Folder): void;
}

function FolderGroup({ folder, folders, tabs, focusedTabId, splitTabId, openFolders, onToggle, onOrganize, onRename, onDelete, onCreateChild }: FolderGroupProps) {
  const menu = useContextMenu();
  const dropMark = useDropMark();
  const open = openFolders[folder.id] ?? true;
  const directTabs = tabs.filter((tab) => tab.folderId === folder.id && !tab.favorite);
  const childFolders = folders.filter((candidate) => candidate.parentId === folder.id);
  const descendantIds = new Set<string>([folder.id]);
  for (let changed = true; changed;) {
    changed = false;
    for (const candidate of folders) {
      if (candidate.parentId && descendantIds.has(candidate.parentId) && !descendantIds.has(candidate.id)) { descendantIds.add(candidate.id); changed = true; }
    }
  }
  const totalTabs = tabs.filter((tab) => tab.folderId && descendantIds.has(tab.folderId) && !tab.favorite).length;
  const entries = [
    ...directTabs.map((tab) => ({ kind: 'tab' as const, position: tab.position, tab })),
    ...childFolders.map((child) => ({ kind: 'folder' as const, position: child.position, folder: child }))
  ].sort((left, right) => left.position - right.position || left.kind.localeCompare(right.kind));
  return <div className="folder-group" {...dropMark} onDrop={(event) => {
    event.preventDefault(); event.stopPropagation(); const id = draggedTab(event); if (id) onOrganize(id, folder.id, undefined, false, folder.pinned);
  }}>
    <button className="folder-row" data-motion={folder.id} aria-expanded={open} onClick={() => onToggle(folder.id)} onContextMenu={menu.onContextMenu}>
      <Icon name={open ? 'folderOpen' : 'folder'} />
      <span className="tab-title">{folder.name}</span><small>{totalTabs}</small>
    </button>
    {menu.anchor && <ContextMenu anchor={menu.anchor} label={folder.name} onClose={menu.close} items={[
      { icon: 'folderPlus', label: 'New subfolder', run: () => onCreateChild(folder) },
      { icon: 'pencil', label: 'Rename folder', run: () => onRename(folder) },
      { icon: 'trash', label: 'Delete folder', danger: true, run: () => onDelete(folder) }
    ]} />}
    {open && <div className="folder-tabs">
      {entries.map((entry) => entry.kind === 'tab'
        ? <TabRow key={entry.tab.id} tab={entry.tab} active={entry.tab.id === focusedTabId} split={entry.tab.id === splitTabId} folderId={folder.id} targetPinned={folder.pinned} onOrganize={onOrganize} />
        : <FolderGroup key={entry.folder.id} folder={entry.folder} folders={folders} tabs={tabs} focusedTabId={focusedTabId} splitTabId={splitTabId} openFolders={openFolders} onToggle={onToggle} onOrganize={onOrganize} onRename={onRename} onDelete={onDelete} onCreateChild={onCreateChild} />)}
      {entries.length === 0 && <span className="empty-drop">Drop tabs here</span>}
    </div>}
  </div>;
}

function SidebarTree({ pinned, folders, tabs, focusedTabId, splitTabId, openFolders, onToggle, onOrganize, onRename, onDelete, onCreateChild }: Omit<FolderGroupProps, 'folder'> & { pinned: boolean }) {
  const entries = [
    ...tabs.filter((tab) => !tab.favorite && !tab.folderId && tab.pinned === pinned).map((tab) => ({ kind: 'tab' as const, position: tab.position, tab })),
    ...folders.filter((folder) => !folder.parentId && folder.pinned === pinned).map((folder) => ({ kind: 'folder' as const, position: folder.position, folder }))
  ].sort((left, right) => left.position - right.position || left.kind.localeCompare(right.kind));

  return <>{entries.map((entry) => entry.kind === 'tab'
    ? <TabRow key={entry.tab.id} tab={entry.tab} active={entry.tab.id === focusedTabId} split={entry.tab.id === splitTabId} targetPinned={pinned} onOrganize={onOrganize} />
    : <FolderGroup key={entry.folder.id} folder={entry.folder} folders={folders} tabs={tabs} focusedTabId={focusedTabId} splitTabId={splitTabId} openFolders={openFolders} onToggle={onToggle} onOrganize={onOrganize} onRename={onRename} onDelete={onDelete} onCreateChild={onCreateChild} />)}</>;
}

function SectionToggle({ label, controls, open, onToggle }: { label: string; controls: string; open: boolean; onToggle(): void }) {
  return <button className="section-label" aria-expanded={open} aria-controls={controls} onClick={onToggle}>
    <Icon name={open ? 'chevronDown' : 'chevronRight'} />{label}
  </button>;
}

/** What is open in the sidebar. The shell's sidebar and the one that slides over pages keep each other up to date. */
export function useSidebarUi() {
  const [ui, setUi] = useState<SidebarUi>({ mode: 'tabs', pinnedOpen: false, favoritesOpen: false, openFolders: {} });
  const latest = useRef(ui);
  useEffect(() => window.northstar.onSidebarUi((next) => { latest.current = next; setUi(next); }), []);
  const updateUi = useCallback((change: Partial<SidebarUi>) => {
    latest.current = { ...latest.current, ...change, openFolders: { ...latest.current.openFolders, ...change.openFolders } };
    setUi(latest.current);
    window.northstar.syncSidebarUi(latest.current);
  }, []);
  return [ui, updateUi] as const;
}

export function useGlyphs(spaces: Space[]) {
  const spaceIds = spaces.map((space) => space.id).join(' ');
  return useMemo(() => spaceGlyphs(spaceIds.split(' ')), [spaceIds]);
}

interface SidebarProps {
  state: BrowserState;
  ui: SidebarUi;
  hidden?: boolean;
  updateUi(change: Partial<SidebarUi>): void;
  onRequest(request: SidebarRequest): void;
}

export function Sidebar({ state, ui, hidden, updateUi, onRequest }: SidebarProps) {
  const { mode, pinnedOpen, favoritesOpen, openFolders } = ui;
  const sidebarRef = useRef<HTMLElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const glyphs = useGlyphs(state.spaces);
  const currentSpace = state.spaces.find((space) => space.id === state.activeSpaceId);
  const spaceTabs = useMemo(() => state.tabs.filter((tab) => tab.spaceId === state.activeSpaceId), [state]);
  const spaceFolders = useMemo(() => state.folders.filter((folder) => folder.spaceId === state.activeSpaceId), [state]);
  const favorites = spaceTabs.filter((tab) => tab.favorite);
  const downloading = state.downloads.some((download) => download.state === 'progressing');
  const activeTab = state.tabs.find((tab) => tab.id === (state.focusedTabId ?? state.activeTabId));
  useSidebarMotion(treeRef, state.activeSpaceId, state.spaces.findIndex((space) => space.id === state.activeSpaceId), activeTab?.id);
  useSpaceSwipe(sidebarRef, treeRef, state.spaces.map((space) => space.id), state.activeSpaceId);

  const togglePanel = (panel: 'history' | 'downloads' | 'archive') => updateUi({ mode: mode === panel ? 'tabs' : panel });
  const toggleFolder = (id: string) => updateUi({ openFolders: { [id]: !(openFolders[id] ?? true) } });

  const organizeTab = async (tabId: string, folderId: string | null, beforeTabId?: string, favorite = false, pinned?: boolean) => {
    const tab = state.tabs.find((candidate) => candidate.id === tabId);
    if (!tab) return;
    if (tab.favorite !== favorite) await window.northstar.toggleFavorite(tabId);
    if (pinned !== undefined && tab.pinned !== pinned) await window.northstar.togglePin(tabId);
    await window.northstar.moveTab(tabId, folderId, beforeTabId);
    if (folderId) updateUi({ openFolders: { [folderId]: true } });
  };

  const deleteFolder = (folder: Folder) => {
    if (confirm(`Delete “${folder.name}”? Its tabs and subfolders will move up one level.`)) void window.northstar.deleteFolder(folder.id);
  };

  return <aside ref={sidebarRef} id="browser-sidebar" className="sidebar" hidden={hidden}>
    <div className="drag-strip" />
    <div className="sidebar-header">
      <button className="space-name" title="Space actions" aria-haspopup="menu" disabled={!currentSpace} onClick={() => currentSpace && window.northstar.showSpaceActions(currentSpace.id)}><GlyphMark glyph={glyphs.get(state.activeSpaceId)} height={26} /><span>{currentSpace?.name ?? 'Personal'}</span><Icon name="more" /></button>
      <button className="icon-button" title="New tab (⌘T)" onClick={() => window.northstar.createTab()}><Icon name="plus" size={18} /></button>
    </div>

    <div className="sidebar-scroll" ref={treeRef}>
      {mode === 'tabs' ? <>
      <section className={`favorites-section ${favorites.length ? '' : 'empty'}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
        event.preventDefault();
        const id = draggedTab(event);
        if (id) void organizeTab(id, null, undefined, true).then(() => updateUi({ favoritesOpen: true }));
      }}>
        {favorites.length > 0 && <>
          <div className="section-heading">
            <SectionToggle label="Favorites" controls="favorite-items" open={favoritesOpen} onToggle={() => updateUi({ favoritesOpen: !favoritesOpen })} />
          </div>
          <div id="favorite-items" className="favorites-grid" hidden={!favoritesOpen}>
            {favorites.map((tab) => <FavoriteTile key={tab.id} tab={tab} active={tab.id === (state.focusedTabId ?? state.activeTabId)} split={tab.id === state.splitTabId} onOrganize={organizeTab} />)}
          </div>
        </>}
      </section>

      <section className="tab-section pinned-tree" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
        event.preventDefault();
        const id = draggedTab(event);
        if (id) void organizeTab(id, null, undefined, false, true).then(() => updateUi({ pinnedOpen: true }));
      }}>
        <div className="section-heading">
          <SectionToggle label="Pinned" controls="pinned-items" open={pinnedOpen} onToggle={() => updateUi({ pinnedOpen: !pinnedOpen })} />
          <button className="icon-button small" title="New folder" onClick={() => onRequest({ kind: 'new-folder' })}><Icon name="folderPlus" /></button>
        </div>
        <div id="pinned-items" hidden={!pinnedOpen}>
          <SidebarTree pinned folders={spaceFolders} tabs={spaceTabs} focusedTabId={state.focusedTabId ?? state.activeTabId} splitTabId={state.splitTabId} openFolders={openFolders} onToggle={toggleFolder} onOrganize={organizeTab} onRename={(folder) => onRequest({ kind: 'rename-folder', folder })} onDelete={deleteFolder} onCreateChild={(folder) => onRequest({ kind: 'new-folder', parent: folder })} />
        </div>
      </section>

      <section className="tab-section regular-tabs" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
        event.preventDefault(); const id = draggedTab(event); if (id) organizeTab(id, null, undefined, false, false);
      }}><div className="section-heading"><p className="section-label">Today</p></div><SidebarTree pinned={false} folders={spaceFolders} tabs={spaceTabs} focusedTabId={state.focusedTabId ?? state.activeTabId} splitTabId={state.splitTabId} openFolders={openFolders} onToggle={toggleFolder} onOrganize={organizeTab} onRename={(folder) => onRequest({ kind: 'rename-folder', folder })} onDelete={deleteFolder} onCreateChild={(folder) => onRequest({ kind: 'new-folder', parent: folder })} /></section>
      </> : mode === 'history' ? <section className="sidebar-panel">
        <div className="panel-heading"><h2>History</h2><button className="icon-button small" title="Close history" onClick={() => updateUi({ mode: 'tabs' })}><Icon name="close" /></button></div>
        <p className="panel-description">Recently visited pages stay on this device.</p>
        <div className="panel-list">
          {state.history.map((entry) => <button className="panel-row history-row" key={entry.id} onClick={() => window.northstar.createTab(entry.url)}>
            <Icon name="globe" /><span><strong>{entry.title || entry.url}</strong><small>{entry.url.replace(/^https?:\/\//, '')}</small></span><time>{formatWhen(entry.visitedAt)}</time>
          </button>)}
          {state.history.length === 0 && <div className="panel-empty"><Icon name="clock" size={27} /><span>Your browsing history will appear here.</span></div>}
        </div>
      </section> : mode === 'downloads' ? <section className="sidebar-panel">
        <div className="panel-heading"><h2>Downloads</h2><button className="icon-button small" title="Close downloads" onClick={() => updateUi({ mode: 'tabs' })}><Icon name="close" /></button></div>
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
      </section> : <section className="sidebar-panel">
        <div className="panel-heading"><h2>Archive</h2><button className="icon-button small" title="Close archive" onClick={() => updateUi({ mode: 'tabs' })}><Icon name="close" /></button></div>
        <p className="panel-description">Archived tabs stay local and can be restored anytime.</p>
        <div className="panel-list">
          {state.archivedTabs.map((tab) => <button className="panel-row archive-row" key={tab.id} onClick={() => window.northstar.restoreTab(tab.id)}>
            <Favicon src={tab.favicon} fallback="archive" /><span><strong>{tab.title || tab.url}</strong><small>{state.spaces.find((space) => space.id === tab.spaceId)?.name ?? 'Space'} · {formatWhen(tab.lastActiveAt)}</small></span><em>Restore</em>
          </button>)}
          {state.archivedTabs.length === 0 && <div className="panel-empty"><Icon name="archive" size={27} /><span>Archived tabs will appear here.</span></div>}
        </div>
      </section>}
    </div>

    {state.permissionRequest && <div className="permission-card">
      <div className="permission-title"><Icon name="shield" /><span>Allow {state.permissionRequest.permission}?</span></div>
      <p>{state.permissionRequest.origin}</p>
      <small>This permission applies to this request only.</small>
      <div><button onClick={() => window.northstar.respondPermission(state.permissionRequest!.id, false)}>Deny</button><button className="allow" onClick={() => window.northstar.respondPermission(state.permissionRequest!.id, true)}>Allow once</button></div>
    </div>}

    <footer className="sidebar-footer">
      <nav className="spaces" aria-label="Spaces">
        {state.spaces.map((space) => <button key={space.id} title={space.name} aria-label={space.name} aria-current={space.id === state.activeSpaceId || undefined} className="space-mark" style={spaceVariables(space.theme ?? defaultTheme(space.color)) as React.CSSProperties} onClick={() => window.northstar.selectSpace(space.id)} onContextMenu={(event) => { event.preventDefault(); window.northstar.showSpaceActions(space.id); }}><GlyphMark glyph={glyphs.get(space.id)} height={20} /></button>)}
        <button className="icon-button small" title="Create space" onClick={() => onRequest({ kind: 'new-space' })}><Icon name="plus" /></button>
      </nav>
      <button className={`icon-button ${mode === 'history' ? 'selected' : ''}`} title="History" onClick={() => togglePanel('history')}><Icon name="clock" /></button>
      <button className={`icon-button ${mode === 'downloads' ? 'selected' : ''} ${downloading ? 'busy' : ''}`} title="Downloads" onClick={() => togglePanel('downloads')}><Icon name="download" /></button>
      <button className={`icon-button ${mode === 'archive' ? 'selected' : ''}`} title="Archived tabs" onClick={() => togglePanel('archive')}><Icon name="archive" /></button>
    </footer>
  </aside>
}
