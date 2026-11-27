import { DragEvent, FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Archive, ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, ChevronUp, Clock3, Columns2, Command, Download, Folder as FolderIcon, FolderPlus, Globe2, LoaderCircle, Minus, MoreHorizontal, PanelLeft, Pencil, Pin, Plus, RotateCw, Search, ShieldCheck, Star, Trash2, X } from 'lucide-react';
import type { BrowserState, BrowserTab, Folder } from './types';

const initialState: BrowserState = { spaces: [], tabs: [], archivedTabs: [], folders: [], history: [], downloads: [], activeSpaceId: '', canGoBack: false, canGoForward: false, loading: false, zoomFactor: 1 };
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

function TabActionMenu({ tab, onDismiss }: { tab: BrowserTab; onDismiss(): void }) {
  const action = (callback: () => void) => { callback(); onDismiss(); };
  return <div className="context-menu" onClick={(event) => event.stopPropagation()}>
    <button onClick={() => action(() => { void window.northstar.openSplit(tab.id); })}><Columns2 size={14} /> Open in split</button>
    <button onClick={() => action(() => { void window.northstar.toggleFavorite(tab.id); })}><Star size={14} />{tab.favorite ? 'Remove favorite' : 'Add to favorites'}</button>
    <button onClick={() => action(() => { void window.northstar.togglePin(tab.id); })}><Pin size={14} />{tab.pinned ? 'Unpin tab' : 'Pin tab'}</button>
    <hr />
    <button onClick={() => action(() => { void window.northstar.archiveTab(tab.id); })}><Archive size={14} /> Archive tab</button>
    <button className="danger" onClick={() => action(() => { void window.northstar.closeTab(tab.id); })}><Trash2 size={14} /> Close permanently</button>
  </div>;
}

function TabRow({ tab, active, split = false, folderId = null, targetPinned, onOrganize }: TabRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuOpen]);
  return <div
    className={`tab-row ${active ? 'active' : ''} ${split ? 'in-split' : ''}`}
    role="button"
    tabIndex={0}
    draggable
    onDragStart={(event) => beginTabDrag(event, tab.id)}
    onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = 'move'; }}
    onDrop={(event) => { event.preventDefault(); event.stopPropagation(); const id = draggedTab(event); if (id && id !== tab.id) onOrganize(id, folderId, tab.id, false, targetPinned); }}
    onClick={() => window.northstar.selectTab(tab.id)}
    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') void window.northstar.selectTab(tab.id); }}
    onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setMenuOpen(true); }}
  >
    <span className="favicon">{tab.favicon ? <img src={tab.favicon} alt="" /> : <Globe2 size={15} />}</span>
    <span className="tab-title">{tab.title || 'New Tab'}</span>
    <span className="tab-actions">
      <span role="button" title="Tab actions" onClick={(event) => { event.stopPropagation(); setMenuOpen((current) => !current); }}><MoreHorizontal size={15} /></span>
    </span>
    {menuOpen && <TabActionMenu tab={tab} onDismiss={() => setMenuOpen(false)} />}
  </div>;
}

function FavoriteTile({ tab, active, split, onOrganize }: { tab: BrowserTab; active: boolean; split: boolean; onOrganize: TabRowProps['onOrganize'] }) {
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuOpen]);
  return <div
    className={`favorite-tile ${active ? 'active' : ''} ${split ? 'in-split' : ''}`}
    title={tab.title}
    role="button"
    tabIndex={0}
    draggable
    onDragStart={(event) => beginTabDrag(event, tab.id)}
    onDragOver={(event) => event.preventDefault()}
    onDrop={(event) => { event.preventDefault(); const id = draggedTab(event); if (id) onOrganize(id, null, tab.id, true); }}
    onClick={() => window.northstar.selectTab(tab.id)}
    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') void window.northstar.selectTab(tab.id); }}
    onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setMenuOpen(true); }}
  >
    <span className="favorite-icon">{tab.favicon ? <img src={tab.favicon} alt="" /> : <Globe2 size={18} />}</span>
    <span>{tab.title || 'New Tab'}</span>
    <span role="button" className="favorite-unstar" title="Tab actions" onClick={(event) => { event.stopPropagation(); setMenuOpen((current) => !current); }}><MoreHorizontal size={11} /></span>
    {menuOpen && <TabActionMenu tab={tab} onDismiss={() => setMenuOpen(false)} />}
  </div>;
}

function FolderGroup({ folder, tabs, focusedTabId, splitTabId, open, onToggle, onOrganize, onRename, onDelete }: {
  folder: Folder; tabs: BrowserTab[]; focusedTabId?: string; splitTabId?: string; open: boolean; onToggle(): void; onOrganize: TabRowProps['onOrganize']; onRename(): void; onDelete(): void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuOpen]);
  return <div className="folder-group" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
    event.preventDefault(); event.stopPropagation(); const id = draggedTab(event); if (id) onOrganize(id, folder.id, undefined, false, false);
  }}>
    <button className="folder-row" onClick={onToggle} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setMenuOpen(true); }}>
      {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      <FolderIcon size={15} fill="currentColor" />
      <span>{folder.name}</span><small>{tabs.length}</small>
    </button>
    {menuOpen && <div className="context-menu folder-menu" onClick={(event) => event.stopPropagation()}>
      <button onClick={() => { setMenuOpen(false); onRename(); }}><Pencil size={14} /> Rename folder</button>
      <button className="danger" onClick={() => { setMenuOpen(false); onDelete(); }}><Trash2 size={14} /> Delete folder</button>
    </div>}
    {open && <div className="folder-tabs">
      {tabs.map((tab) => <TabRow key={tab.id} tab={tab} active={tab.id === focusedTabId} split={tab.id === splitTabId} folderId={folder.id} targetPinned={false} onOrganize={onOrganize} />)}
      {tabs.length === 0 && <span className="empty-drop">Drop tabs here</span>}
    </div>}
  </div>;
}

export function App() {
  const [state, setState] = useState(initialState);
  const [commandOpen, setCommandOpen] = useState(false);
  const [command, setCommand] = useState('');
  const [notice, setNotice] = useState('');
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({});
  const [sidebarMode, setSidebarMode] = useState<'tabs' | 'history' | 'downloads' | 'archive'>('tabs');
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const commandRef = useRef<HTMLInputElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const currentSpace = state.spaces.find((space) => space.id === state.activeSpaceId);
  const activeTab = state.tabs.find((tab) => tab.id === (state.focusedTabId ?? state.activeTabId));
  const spaceTabs = useMemo(() => state.tabs.filter((tab) => tab.spaceId === state.activeSpaceId), [state]);
  const spaceFolders = useMemo(() => state.folders.filter((folder) => folder.spaceId === state.activeSpaceId), [state]);
  const favorites = spaceTabs.filter((tab) => tab.favorite);
  const pinned = spaceTabs.filter((tab) => !tab.favorite && !tab.folderId && tab.pinned);
  const regular = spaceTabs.filter((tab) => !tab.favorite && !tab.folderId && !tab.pinned);
  const splitCandidate = spaceTabs.find((tab) => tab.id !== state.activeTabId);

  useEffect(() => {
    window.northstar.getState().then(setState);
    return window.northstar.onState(setState);
  }, []);
  useEffect(() => window.northstar.onFocusCommandBar(() => {
    setCommand(activeTab?.url.startsWith('data:') ? '' : activeTab?.url ?? ''); setCommandOpen(true);
    requestAnimationFrame(() => commandRef.current?.select());
  }), [activeTab?.url]);
  useEffect(() => window.northstar.onFocusFind(() => {
    setFindOpen(true);
    requestAnimationFrame(() => findRef.current?.select());
  }), []);
  useEffect(() => {
    window.northstar.setOverlayOpen(commandOpen);
    if (commandOpen) requestAnimationFrame(() => commandRef.current?.select());
  }, [commandOpen]);
  useLayoutEffect(() => {
    const element = contentRef.current;
    if (!element) return;
    const update = () => {
      const box = element.getBoundingClientRect();
      window.northstar.setContentBounds({ x: box.left, y: box.top, width: box.width, height: box.height });
    };
    const observer = new ResizeObserver(update); observer.observe(element); update();
    return () => observer.disconnect();
  }, []);

  const submitCommand = (event: FormEvent) => {
    event.preventDefault(); window.northstar.navigate(command); setCommandOpen(false);
  };

  const closeFind = () => {
    setFindOpen(false);
    setFindText('');
    void window.northstar.stopFind();
  };

  const organizeTab = async (tabId: string, folderId: string | null, beforeTabId?: string, favorite = false, pinned?: boolean) => {
    const tab = state.tabs.find((candidate) => candidate.id === tabId);
    if (!tab) return;
    if (tab.favorite !== favorite) await window.northstar.toggleFavorite(tabId);
    if (pinned !== undefined && tab.pinned !== pinned) await window.northstar.togglePin(tabId);
    await window.northstar.moveTab(tabId, folderId, beforeTabId);
    if (folderId) setOpenFolders((current) => ({ ...current, [folderId]: true }));
  };

  const renameFolder = (folder: Folder) => {
    const name = prompt('Folder name', folder.name);
    if (name?.trim()) void window.northstar.renameFolder(folder.id, name.trim());
  };

  const deleteFolder = (folder: Folder) => {
    if (confirm(`Delete “${folder.name}”? Its tabs will move back to Today.`)) void window.northstar.deleteFolder(folder.id);
  };

  const importArc = async () => {
    try {
      const result = await window.northstar.importArc();
      if (!result.canceled) {
        setNotice(`Imported ${result.tabs} tabs across ${result.spaces} spaces`);
        window.setTimeout(() => setNotice(''), 5000);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Arc import failed');
    }
  };

  return <main className="app-shell" style={{ '--space-color': currentSpace?.color ?? '#9b8afb' } as React.CSSProperties}>
    <aside className="sidebar">
      <div className="drag-strip" />
      <div className="sidebar-header">
        <button className="space-name"><span className="space-dot" />{currentSpace?.name ?? 'Personal'}<MoreHorizontal size={15} /></button>
        <button className="icon-button" title="New tab" onClick={() => window.northstar.createTab()}><Plus size={18} /></button>
      </div>
      <button className="search-button" onClick={() => { setCommand(''); setCommandOpen(true); requestAnimationFrame(() => commandRef.current?.focus()); }}>
        <Search size={15} /><span>Search or enter URL</span><kbd>⌘ L</kbd>
      </button>

      <div className="sidebar-scroll">
        {sidebarMode === 'tabs' ? <>
        <section className={`favorites-section ${favorites.length ? '' : 'empty'}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
          event.preventDefault(); const id = draggedTab(event); if (id) organizeTab(id, null, undefined, true);
        }}>
          {favorites.length > 0 && <><p className="section-label">Favorites</p><div className="favorites-grid">{favorites.map((tab) => <FavoriteTile key={tab.id} tab={tab} active={tab.id === (state.focusedTabId ?? state.activeTabId)} split={tab.id === state.splitTabId} onOrganize={organizeTab} />)}</div></>}
        </section>

        {pinned.length > 0 && <section className="tab-section" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
          event.preventDefault(); const id = draggedTab(event); if (id) organizeTab(id, null, undefined, false, true);
        }}><p className="section-label">Pinned</p>{pinned.map((tab) => <TabRow key={tab.id} tab={tab} active={tab.id === (state.focusedTabId ?? state.activeTabId)} split={tab.id === state.splitTabId} targetPinned={true} onOrganize={organizeTab} />)}</section>}

        <section className="folders-section">
          <div className="section-heading"><p className="section-label">Folders</p><button title="New folder" onClick={() => { const name = prompt('Folder name'); if (name) window.northstar.createFolder(name); }}><FolderPlus size={14} /></button></div>
          {spaceFolders.map((folder) => <FolderGroup key={folder.id} folder={folder} tabs={spaceTabs.filter((tab) => tab.folderId === folder.id && !tab.favorite)} focusedTabId={state.focusedTabId ?? state.activeTabId} splitTabId={state.splitTabId} open={openFolders[folder.id] ?? true} onToggle={() => setOpenFolders((current) => ({ ...current, [folder.id]: !(current[folder.id] ?? true) }))} onOrganize={organizeTab} onRename={() => renameFolder(folder)} onDelete={() => deleteFolder(folder)} />)}
          {spaceFolders.length === 0 && <div className="folder-empty">Create a folder, then drag tabs into it</div>}
        </section>

        <section className="tab-section regular-tabs" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
          event.preventDefault(); const id = draggedTab(event); if (id) organizeTab(id, null, undefined, false, false);
        }}><p className="section-label">Today</p>{regular.map((tab) => <TabRow key={tab.id} tab={tab} active={tab.id === (state.focusedTabId ?? state.activeTabId)} split={tab.id === state.splitTabId} targetPinned={false} onOrganize={organizeTab} />)}</section>
        </> : sidebarMode === 'history' ? <section className="sidebar-panel">
          <div className="panel-heading"><span><Clock3 size={15} /> History</span><button title="Close history" onClick={() => setSidebarMode('tabs')}><X size={15} /></button></div>
          <p className="panel-description">Recently visited pages stay on this device.</p>
          <div className="panel-list">
            {state.history.map((entry) => <button className="panel-row history-row" key={entry.id} onClick={() => window.northstar.createTab(entry.url)}>
              <Globe2 size={15} /><span><strong>{entry.title || entry.url}</strong><small>{entry.url.replace(/^https?:\/\//, '')}</small></span><time>{formatWhen(entry.visitedAt)}</time>
            </button>)}
            {state.history.length === 0 && <div className="panel-empty"><Clock3 size={22} /><span>Your browsing history will appear here.</span></div>}
          </div>
        </section> : sidebarMode === 'downloads' ? <section className="sidebar-panel">
          <div className="panel-heading"><span><Download size={15} /> Downloads</span><button title="Close downloads" onClick={() => setSidebarMode('tabs')}><X size={15} /></button></div>
          <p className="panel-description">Files save to your system Downloads folder.</p>
          <div className="panel-list">
            {state.downloads.map((download) => {
              const percent = download.totalBytes > 0 ? Math.min(100, (download.receivedBytes / download.totalBytes) * 100) : 0;
              return <button className={`panel-row download-row ${download.state}`} key={download.id} disabled={!download.path || download.state !== 'completed'} onClick={() => download.path && window.northstar.revealDownload(download.path)}>
                <span className="download-icon">{download.state === 'completed' ? <Check size={15} /> : <Download size={15} />}</span>
                <span><strong>{download.filename}</strong><small>{download.state === 'progressing' ? `${formatBytes(download.receivedBytes)} of ${formatBytes(download.totalBytes)}` : `${download.state} · ${formatBytes(download.totalBytes)}`}</small>{download.state === 'progressing' && <i><b style={{ width: `${percent}%` }} /></i>}</span>
              </button>;
            })}
            {state.downloads.length === 0 && <div className="panel-empty"><Download size={22} /><span>Your downloads will appear here.</span></div>}
          </div>
        </section> : <section className="sidebar-panel">
          <div className="panel-heading"><span><Archive size={15} /> Archive</span><button title="Close archive" onClick={() => setSidebarMode('tabs')}><X size={15} /></button></div>
          <p className="panel-description">Archived tabs stay local and can be restored anytime.</p>
          <div className="panel-list">
            {state.archivedTabs.map((tab) => <button className="panel-row archive-row" key={tab.id} onClick={() => window.northstar.restoreTab(tab.id)}>
              <Archive size={15} /><span><strong>{tab.title || tab.url}</strong><small>{state.spaces.find((space) => space.id === tab.spaceId)?.name ?? 'Space'} · {formatWhen(tab.lastActiveAt)}</small></span><em>Restore</em>
            </button>)}
            {state.archivedTabs.length === 0 && <div className="panel-empty"><Archive size={22} /><span>Archived tabs will appear here.</span></div>}
          </div>
        </section>}
      </div>

      {state.permissionRequest && <div className="permission-card">
        <div className="permission-title"><ShieldCheck size={16} /><span>Allow {state.permissionRequest.permission}?</span></div>
        <p>{state.permissionRequest.origin}</p>
        <small>This permission applies to this request only.</small>
        <div><button onClick={() => window.northstar.respondPermission(state.permissionRequest!.id, false)}>Deny</button><button className="allow" onClick={() => window.northstar.respondPermission(state.permissionRequest!.id, true)}>Allow once</button></div>
      </div>}

      <div className="spaces">
        <button className="import-button" title="Import Arc sidebar archive" onClick={importArc}><Download size={14} /><span>Import</span></button>
        {state.spaces.map((space) => <button key={space.id} title={space.name} className={`space-pill ${space.id === state.activeSpaceId ? 'active' : ''}`} style={{ background: space.color }} onClick={() => window.northstar.selectSpace(space.id)} />)}
        <button className="add-space" title="Create space" onClick={() => { const name = prompt('Space name'); if (name) window.northstar.createSpace(name); }}><Plus size={14} /></button>
      </div>
    </aside>
    <section className={`browser-area ${findOpen ? 'finding' : ''}`}>
      <header className="toolbar">
        <button className="icon-button" disabled={!state.canGoBack} onClick={() => window.northstar.goBack()}><ArrowLeft size={17} /></button>
        <button className="icon-button" disabled={!state.canGoForward} onClick={() => window.northstar.goForward()}><ArrowRight size={17} /></button>
        <button className="icon-button" onClick={() => window.northstar.reload()}>{state.loading ? <LoaderCircle className="spin" size={16} /> : <RotateCw size={15} />}</button>
        <button className="location-pill" onClick={() => { setCommand(activeTab?.url.startsWith('data:') ? '' : activeTab?.url ?? ''); setCommandOpen(true); requestAnimationFrame(() => commandRef.current?.select()); }}>
          <span>{activeTab?.title || 'New Tab'}</span>
        </button>
        <div className="zoom-controls">
          <button title="Zoom out" onClick={() => window.northstar.setZoom('out')}><Minus size={13} /></button>
          <button title="Reset zoom" onClick={() => window.northstar.setZoom('reset')}>{Math.round(state.zoomFactor * 100)}%</button>
          <button title="Zoom in" onClick={() => window.northstar.setZoom('in')}><Plus size={13} /></button>
        </div>
        <button className={`icon-button ${findOpen ? 'selected' : ''}`} title="Find in page" onClick={() => { setFindOpen(true); requestAnimationFrame(() => findRef.current?.select()); }}><Search size={15} /></button>
        <button className={`icon-button ${state.splitTabId ? 'selected' : ''}`} disabled={!state.splitTabId && !splitCandidate} title={state.splitTabId ? 'Close split view' : 'Split with another tab'} onClick={() => state.splitTabId ? window.northstar.closeSplit() : splitCandidate && window.northstar.openSplit(splitCandidate.id)}><Columns2 size={16} /></button>
        <button className={`icon-button ${sidebarMode === 'history' ? 'selected' : ''}`} title="History" onClick={() => setSidebarMode(sidebarMode === 'history' ? 'tabs' : 'history')}><Clock3 size={16} /></button>
        <button className={`icon-button download-toolbar ${sidebarMode === 'downloads' ? 'selected' : ''}`} title="Downloads" onClick={() => setSidebarMode(sidebarMode === 'downloads' ? 'tabs' : 'downloads')}><Download size={16} />{state.downloads.some((download) => download.state === 'progressing') && <i />}</button>
        <button className={`icon-button archive-toolbar ${sidebarMode === 'archive' ? 'selected' : ''}`} title="Archived tabs" onClick={() => setSidebarMode(sidebarMode === 'archive' ? 'tabs' : 'archive')}><Archive size={16} />{state.archivedTabs.length > 0 && <i>{Math.min(99, state.archivedTabs.length)}</i>}</button>
        <button className="icon-button" title="Show tabs" onClick={() => setSidebarMode('tabs')}><PanelLeft size={16} /></button>
      </header>
      {findOpen && <form className="find-bar" onSubmit={(event) => { event.preventDefault(); void window.northstar.findInPage(findText, true, true); }}>
        <Search size={14} />
        <input ref={findRef} autoFocus value={findText} onChange={(event) => { const value = event.target.value; setFindText(value); void window.northstar.findInPage(value); }} onKeyDown={(event) => {
          if (event.key === 'Escape') closeFind();
          if (event.key === 'Enter') { event.preventDefault(); void window.northstar.findInPage(findText, true, !event.shiftKey); }
        }} placeholder="Find in page" />
        <span className="find-count">{state.findResult?.matches ? `${state.findResult.activeMatchOrdinal} of ${state.findResult.matches}` : findText ? 'No matches' : ''}</span>
        <button type="button" title="Previous match" onClick={() => window.northstar.findInPage(findText, true, false)}><ChevronUp size={15} /></button>
        <button type="button" title="Next match" onClick={() => window.northstar.findInPage(findText, true, true)}><ChevronDown size={15} /></button>
        <button type="button" title="Close find" onClick={closeFind}><X size={15} /></button>
      </form>}
      <div className="web-content" ref={contentRef} />
    </section>
    {commandOpen && <div className="command-backdrop" onMouseDown={() => setCommandOpen(false)}>
      <form className="command-bar" onSubmit={submitCommand} onMouseDown={(event) => event.stopPropagation()}>
        <Search size={21} />
        <input ref={commandRef} autoFocus value={command} onChange={(event) => setCommand(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') setCommandOpen(false); }} placeholder="Search or enter URL" />
        <span className="command-hint"><Command size={13} /> Enter</span>
      </form>
    </div>}
    {notice && <div className="toast">{notice}</div>}
  </main>;
}
