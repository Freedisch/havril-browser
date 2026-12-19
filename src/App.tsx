import { DragEvent, FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Archive, ArrowLeft, ArrowRight, Check, ChevronDown, ChevronRight, ChevronUp, Clock3, Columns2, Command, Download, Folder as FolderIcon, FolderPlus, Globe2, LoaderCircle, Minus, MoreHorizontal, PanelLeft, Pencil, PictureInPicture2, Pin, Plus, RotateCw, Search, ShieldCheck, Star, Trash2, X } from 'lucide-react';
import { defaultTheme, type SpaceTheme } from '../electron/space-theme';
import { SpaceThemeEditor } from './SpaceThemeEditor';
import type { BrowserState, BrowserTab, Folder } from './types';

const initialState: BrowserState = { spaces: [], tabs: [], archivedTabs: [], folders: [], history: [], downloads: [], activeSpaceId: '', canGoBack: false, canGoForward: false, loading: false, zoomFactor: 1, miniPlayerEnabled: true };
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
    onDrop={(event) => { event.preventDefault(); event.stopPropagation(); const id = draggedTab(event); if (id && id !== tab.id) onOrganize(id, null, tab.id, true); }}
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
  const [menuOpen, setMenuOpen] = useState(false);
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
  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    document.addEventListener('click', close);
    return () => document.removeEventListener('click', close);
  }, [menuOpen]);
  return <div className="folder-group" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
    event.preventDefault(); event.stopPropagation(); const id = draggedTab(event); if (id) onOrganize(id, folder.id, undefined, false, folder.pinned);
  }}>
    <button className="folder-row" onClick={() => onToggle(folder.id)} onContextMenu={(event) => { event.preventDefault(); event.stopPropagation(); setMenuOpen(true); }}>
      {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
      <FolderIcon size={15} fill="currentColor" />
      <span>{folder.name}</span><small>{totalTabs}</small>
    </button>
    {menuOpen && <div className="context-menu folder-menu" onClick={(event) => event.stopPropagation()}>
      <button onClick={() => { setMenuOpen(false); onCreateChild(folder); }}><FolderPlus size={14} /> New subfolder</button>
      <button onClick={() => { setMenuOpen(false); onRename(folder); }}><Pencil size={14} /> Rename folder</button>
      <button className="danger" onClick={() => { setMenuOpen(false); onDelete(folder); }}><Trash2 size={14} /> Delete folder</button>
    </div>}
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

interface NameRequest {
  title: string;
  initialName?: string;
  submit(name: string): Promise<void>;
}

function NameDialog({ request, onClose }: { request: NameRequest; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(request.initialName ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    dialog.current?.showModal();
    input.current?.select();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    try {
      await request.submit(name.trim());
      onClose();
    } catch {
      setError('Couldn’t save the name. Try again.');
      setSaving(false);
    }
  };

  return <dialog ref={dialog} className="name-dialog" aria-labelledby="name-title"
    onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}>
    <form onSubmit={submit}>
      <label id="name-title" htmlFor="item-name">{request.title}</label>
      <input id="item-name" ref={input} value={name} onChange={(event) => setName(event.target.value)} />
      {error && <span role="alert">{error}</span>}
      <div>
        <button type="button" disabled={saving} onClick={onClose}>Cancel</button>
        <button type="submit" disabled={saving || !name.trim()}>{request.initialName ? 'Save' : 'Create'}</button>
      </div>
    </form>
  </dialog>;
}

function SectionToggle({ label, controls, open, onToggle }: { label: string; controls: string; open: boolean; onToggle(): void }) {
  const Chevron = open ? ChevronDown : ChevronRight;
  return <button className="section-label" aria-expanded={open} aria-controls={controls} onClick={onToggle}>
    <Chevron size={14} aria-hidden="true" />{label}
  </button>;
}

export function App() {
  const [state, setState] = useState(initialState);
  const [nameRequest, setNameRequest] = useState<NameRequest | null>(null);
  const [themeEdit, setThemeEdit] = useState<{ id: string; draft: SpaceTheme } | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [command, setCommand] = useState('');
  const [notice, setNotice] = useState('');
  const [openFolders, setOpenFolders] = useState<Record<string, boolean>>({});
  const [pinnedOpen, setPinnedOpen] = useState(true);
  const [favoritesOpen, setFavoritesOpen] = useState(true);
  const [sidebarMode, setSidebarMode] = useState<'tabs' | 'history' | 'downloads' | 'archive'>('tabs');
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const commandRef = useRef<HTMLInputElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const currentSpace = state.spaces.find((space) => space.id === state.activeSpaceId);
  const editingSpace = themeEdit && state.spaces.find(space => space.id === themeEdit.id);
  const theme = editingSpace && themeEdit.id === currentSpace?.id ? themeEdit.draft : currentSpace?.theme;
  const themeStyle = {
    '--space-color': theme?.color ?? currentSpace?.color ?? '#9b8afb',
    '--blend-color': theme?.blend ?? theme?.color,
    '--theme-angle': theme && `${theme.angle}deg`,
    '--tint': theme && `${theme.intensity}%`
  } as React.CSSProperties;
  const activeTab = state.tabs.find((tab) => tab.id === (state.focusedTabId ?? state.activeTabId));
  const spaceTabs = useMemo(() => state.tabs.filter((tab) => tab.spaceId === state.activeSpaceId), [state]);
  const spaceFolders = useMemo(() => state.folders.filter((folder) => folder.spaceId === state.activeSpaceId), [state]);
  const favorites = spaceTabs.filter((tab) => tab.favorite);
  const splitCandidate = spaceTabs.find((tab) => tab.id !== state.activeTabId);

  useEffect(() => {
    window.northstar.getState().then(setState);
    return window.northstar.onState(setState);
  }, []);
  useEffect(() => window.northstar.onEditSpaceTheme(space => {
    setCommandOpen(false);
    setNameRequest(null);
    setThemeEdit({ id: space.id, draft: space.theme ?? defaultTheme(space.color) });
  }), []);
  useEffect(() => window.northstar.onFocusCommandBar((address) => {
    setThemeEdit(null);
    setNameRequest(null);
    setCommand(address); setCommandOpen(true);
    requestAnimationFrame(() => commandRef.current?.select());
  }), []);
  useEffect(() => window.northstar.onFocusFind(() => {
    setThemeEdit(null);
    setNameRequest(null);
    setCommandOpen(false);
    setFindOpen(true);
    requestAnimationFrame(() => findRef.current?.select());
  }), []);
  useEffect(() => {
    window.northstar.setOverlayOpen(commandOpen || Boolean(nameRequest) || Boolean(editingSpace));
    if (commandOpen) requestAnimationFrame(() => commandRef.current?.select());
  }, [commandOpen, nameRequest, !!editingSpace]);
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
    setNameRequest({ title: 'Rename folder', initialName: folder.name, submit: (name) => window.northstar.renameFolder(folder.id, name) });
  };

  const deleteFolder = (folder: Folder) => {
    if (confirm(`Delete “${folder.name}”? Its tabs and subfolders will move up one level.`)) void window.northstar.deleteFolder(folder.id);
  };

  const createChildFolder = (folder: Folder) => {
    setNameRequest({ title: `New folder inside “${folder.name}”`, submit: async (name) => {
      await window.northstar.createFolder(name, folder.id);
      setOpenFolders((current) => ({ ...current, [folder.id]: true }));
    } });
  };

  const importArc = async () => {
    try {
      const result = await window.northstar.importArc();
      if (!result.canceled) {
        setNotice(`Imported ${result.folders} folders and ${result.tabs} tabs across ${result.spaces} spaces`);
        window.setTimeout(() => setNotice(''), 5000);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Arc import failed');
    }
  };

  const toggleMiniPlayer = async () => {
    const enabled = await window.northstar.toggleMiniPlayer();
    setNotice(`Automatic mini-player ${enabled ? 'enabled' : 'disabled'}`);
    window.setTimeout(() => setNotice(''), 3000);
  };

  return <main className="app-shell" data-appearance={theme?.appearance} style={themeStyle}>
    <aside className="sidebar">
      <div className="drag-strip" />
      <div className="sidebar-header">
        <button className="space-name" title="Space actions" aria-haspopup="menu" disabled={!currentSpace} onClick={() => currentSpace && window.northstar.showSpaceActions(currentSpace.id)}><span className="space-dot" />{currentSpace?.name ?? 'Personal'}<MoreHorizontal size={15} /></button>
        <button className="icon-button" title="New tab" onClick={() => window.northstar.createTab()}><Plus size={18} /></button>
      </div>
      <button className="search-button" onClick={() => { setCommand(''); setCommandOpen(true); requestAnimationFrame(() => commandRef.current?.focus()); }}>
        <Search size={15} /><span>Search or enter URL</span><kbd>⌘ L</kbd>
      </button>

      <div className="sidebar-scroll">
        {sidebarMode === 'tabs' ? <>
        <section className={`favorites-section ${favorites.length ? '' : 'empty'}`} onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
          event.preventDefault();
          const id = draggedTab(event);
          if (id) void organizeTab(id, null, undefined, true).then(() => setFavoritesOpen(true));
        }}>
          {favorites.length > 0 && <>
            <div className="section-heading">
              <SectionToggle label="Favorites" controls="favorite-items" open={favoritesOpen} onToggle={() => setFavoritesOpen(open => !open)} />
            </div>
            <div id="favorite-items" className="favorites-grid" hidden={!favoritesOpen}>
              {favorites.map((tab) => <FavoriteTile key={tab.id} tab={tab} active={tab.id === (state.focusedTabId ?? state.activeTabId)} split={tab.id === state.splitTabId} onOrganize={organizeTab} />)}
            </div>
          </>}
        </section>

        <section className="tab-section pinned-tree" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
          event.preventDefault();
          const id = draggedTab(event);
          if (id) void organizeTab(id, null, undefined, false, true).then(() => setPinnedOpen(true));
        }}>
          <div className="section-heading">
            <SectionToggle label="Pinned" controls="pinned-items" open={pinnedOpen} onToggle={() => setPinnedOpen(open => !open)} />
            <button title="New folder" onClick={() => setNameRequest({ title: 'New folder', submit: async (name) => {
              await window.northstar.createFolder(name);
              setPinnedOpen(true);
            } })}><FolderPlus size={14} /></button>
          </div>
          <div id="pinned-items" hidden={!pinnedOpen}>
            <SidebarTree pinned folders={spaceFolders} tabs={spaceTabs} focusedTabId={state.focusedTabId ?? state.activeTabId} splitTabId={state.splitTabId} openFolders={openFolders} onToggle={(id) => setOpenFolders((current) => ({ ...current, [id]: !(current[id] ?? true) }))} onOrganize={organizeTab} onRename={renameFolder} onDelete={deleteFolder} onCreateChild={createChildFolder} />
          </div>
        </section>

        <section className="tab-section regular-tabs" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
          event.preventDefault(); const id = draggedTab(event); if (id) organizeTab(id, null, undefined, false, false);
        }}><p className="section-label">Today</p><SidebarTree pinned={false} folders={spaceFolders} tabs={spaceTabs} focusedTabId={state.focusedTabId ?? state.activeTabId} splitTabId={state.splitTabId} openFolders={openFolders} onToggle={(id) => setOpenFolders((current) => ({ ...current, [id]: !(current[id] ?? true) }))} onOrganize={organizeTab} onRename={renameFolder} onDelete={deleteFolder} onCreateChild={createChildFolder} /></section>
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
        <button className="import-button" title="Import current Arc sidebar" onClick={importArc}><Download size={14} /><span>Import</span></button>
        {state.spaces.map((space) => <button key={space.id} title={space.name} className={`space-pill ${space.id === state.activeSpaceId ? 'active' : ''}`} style={{ background: space.color }} onClick={() => window.northstar.selectSpace(space.id)} onContextMenu={(event) => { event.preventDefault(); window.northstar.showSpaceActions(space.id); }} />)}
        <button className="add-space" title="Create space" onClick={() => setNameRequest({ title: 'New space', submit: (name) => window.northstar.createSpace(name) })}><Plus size={14} /></button>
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
        <button className={`icon-button mini-player-toolbar ${state.miniPlayerEnabled ? 'selected' : ''} ${state.miniPlayerTabId ? 'playing' : ''}`} title={`Automatic mini-player: ${state.miniPlayerEnabled ? 'On' : 'Off'}`} onClick={toggleMiniPlayer}><PictureInPicture2 size={16} />{state.miniPlayerTabId && <i />}</button>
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
    {editingSpace && themeEdit && <SpaceThemeEditor key={editingSpace.id} name={editingSpace.name} draft={themeEdit.draft}
      onChange={draft => setThemeEdit({ id: editingSpace.id, draft })}
      onSave={() => window.northstar.saveSpaceTheme(editingSpace.id, themeEdit.draft)}
      onClose={() => setThemeEdit(null)} />}
    {nameRequest && <NameDialog request={nameRequest} onClose={() => setNameRequest(null)} />}
    {notice && <div className="toast">{notice}</div>}
  </main>;
}
