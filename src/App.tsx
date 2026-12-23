import { DragEvent, FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PAGE_RADIUS } from '../electron/layout';
import { spaceGlyphs, spaceVariables } from '../electron/space-look';
import { defaultTheme, type SpaceTheme } from '../electron/space-theme';
import { BlockField, GlyphMark, Loader } from './Blocks';
import { ContextMenu, useContextMenu, type MenuItem } from './ContextMenu';
import { Favicon } from './Favicon';
import { Icon } from './icons';
import { useSidebarMotion } from './motion';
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
  return <button className="section-label" aria-expanded={open} aria-controls={controls} onClick={onToggle}>
    <Icon name={open ? 'chevronDown' : 'chevronRight'} />{label}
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
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [sidebarMode, setSidebarMode] = useState<'tabs' | 'history' | 'downloads' | 'archive'>('tabs');
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const commandRef = useRef<HTMLInputElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const treeRef = useRef<HTMLDivElement>(null);
  const currentSpace = state.spaces.find((space) => space.id === state.activeSpaceId);
  const editingSpace = themeEdit && state.spaces.find(space => space.id === themeEdit.id);
  const theme = editingSpace && themeEdit.id === currentSpace?.id
    ? themeEdit.draft : currentSpace?.theme ?? defaultTheme(currentSpace?.color ?? '#9b8afb');
  const themeStyle = useMemo(() => ({
    ...spaceVariables(theme),
    '--sidebar-zoom': state.zoomFactor,
    '--page-radius': `${PAGE_RADIUS}px`
  }) as React.CSSProperties, [theme.color, theme.blend, theme.intensity, state.zoomFactor]);
  const spaceIds = state.spaces.map((space) => space.id).join(' ');
  const glyphs = useMemo(() => spaceGlyphs(spaceIds.split(' ')), [spaceIds]);
  const activeTab = state.tabs.find((tab) => tab.id === (state.focusedTabId ?? state.activeTabId));
  const address = activeTab?.url.startsWith('data:') ? '' : activeTab?.url ?? '';
  const spaceTabs = useMemo(() => state.tabs.filter((tab) => tab.spaceId === state.activeSpaceId), [state]);
  const spaceFolders = useMemo(() => state.folders.filter((folder) => folder.spaceId === state.activeSpaceId), [state]);
  const favorites = spaceTabs.filter((tab) => tab.favorite);
  const downloading = state.downloads.some((download) => download.state === 'progressing');
  useSidebarMotion(treeRef, state.activeSpaceId, state.spaces.findIndex((space) => space.id === state.activeSpaceId), activeTab?.id);
  const splitCandidate = spaceTabs.find((tab) => tab.id !== state.activeTabId);

  useEffect(() => {
    window.northstar.getState().then(setState);
    return window.northstar.onState(setState);
  }, []);
  const permissionId = state.permissionRequest?.id;
  useEffect(() => {
    if (permissionId) setSidebarOpen(true);
  }, [permissionId]);
  useEffect(() => window.northstar.onEditSpaceTheme(space => {
    setCommandOpen(false);
    setNameRequest(null);
    setThemeEdit({ id: space.id, draft: space.theme ?? defaultTheme(space.color) });
  }), []);
  const newFolder = () => setNameRequest({ title: 'New folder', submit: async name => {
    await window.northstar.createFolder(name);
    setPinnedOpen(true);
  } });
  const newSpace = () => setNameRequest({ title: 'New space', submit: name => window.northstar.createSpace(name) });
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => window.northstar.onPaletteCommand(command => {
    if (command === 'import') { void importArc(); return; }
    setSidebarOpen(true);
    if (command === 'folder' || command === 'space') {
      setSidebarMode('tabs');
      if (command === 'folder') newFolder();
      else newSpace();
    } else setSidebarMode(command);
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
    window.northstar.setOverlayOpen(Boolean(nameRequest) || Boolean(editingSpace));
  }, [nameRequest, !!editingSpace]);
  useEffect(() => { setCommandOpen(false); }, [activeTab?.id]);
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
    event.preventDefault();
    if (command.trim()) void window.northstar.navigate(command);
    setCommandOpen(false);
  };

  const toggleSidebarPanel = (panel: 'history' | 'downloads' | 'archive') => {
    setSidebarMode(sidebarOpen && sidebarMode === panel ? 'tabs' : panel);
    setSidebarOpen(true);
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
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Arc import failed');
    }
  };

  const toggleMiniPlayer = async () => {
    const enabled = await window.northstar.toggleMiniPlayer();
    setNotice(`Automatic mini-player ${enabled ? 'enabled' : 'disabled'}`);
  };

  return <main className="app-shell" data-appearance={theme.appearance} style={themeStyle}>
    <aside id="browser-sidebar" className="sidebar" hidden={!sidebarOpen}>
      <div className="drag-strip" />
      <div className="sidebar-header">
        <button className="space-name" title="Space actions" aria-haspopup="menu" disabled={!currentSpace} onClick={() => currentSpace && window.northstar.showSpaceActions(currentSpace.id)}><GlyphMark glyph={glyphs.get(state.activeSpaceId)} height={26} /><span>{currentSpace?.name ?? 'Personal'}</span><Icon name="more" /></button>
        <button className="icon-button" title="New tab (⌘T)" onClick={() => window.northstar.createTab()}><Icon name="plus" size={18} /></button>
      </div>

      <div className="sidebar-scroll" ref={treeRef}>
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
            <button className="icon-button small" title="New folder" onClick={newFolder}><Icon name="folderPlus" /></button>
          </div>
          <div id="pinned-items" hidden={!pinnedOpen}>
            <SidebarTree pinned folders={spaceFolders} tabs={spaceTabs} focusedTabId={state.focusedTabId ?? state.activeTabId} splitTabId={state.splitTabId} openFolders={openFolders} onToggle={(id) => setOpenFolders((current) => ({ ...current, [id]: !(current[id] ?? true) }))} onOrganize={organizeTab} onRename={renameFolder} onDelete={deleteFolder} onCreateChild={createChildFolder} />
          </div>
        </section>

        <section className="tab-section regular-tabs" onDragOver={(event) => event.preventDefault()} onDrop={(event) => {
          event.preventDefault(); const id = draggedTab(event); if (id) organizeTab(id, null, undefined, false, false);
        }}><div className="section-heading"><p className="section-label">Today</p></div><SidebarTree pinned={false} folders={spaceFolders} tabs={spaceTabs} focusedTabId={state.focusedTabId ?? state.activeTabId} splitTabId={state.splitTabId} openFolders={openFolders} onToggle={(id) => setOpenFolders((current) => ({ ...current, [id]: !(current[id] ?? true) }))} onOrganize={organizeTab} onRename={renameFolder} onDelete={deleteFolder} onCreateChild={createChildFolder} /></section>
        </> : sidebarMode === 'history' ? <section className="sidebar-panel">
          <div className="panel-heading"><h2>History</h2><button className="icon-button small" title="Close history" onClick={() => setSidebarMode('tabs')}><Icon name="close" /></button></div>
          <p className="panel-description">Recently visited pages stay on this device.</p>
          <div className="panel-list">
            {state.history.map((entry) => <button className="panel-row history-row" key={entry.id} onClick={() => window.northstar.createTab(entry.url)}>
              <Icon name="globe" /><span><strong>{entry.title || entry.url}</strong><small>{entry.url.replace(/^https?:\/\//, '')}</small></span><time>{formatWhen(entry.visitedAt)}</time>
            </button>)}
            {state.history.length === 0 && <div className="panel-empty"><Icon name="clock" size={27} /><span>Your browsing history will appear here.</span></div>}
          </div>
        </section> : sidebarMode === 'downloads' ? <section className="sidebar-panel">
          <div className="panel-heading"><h2>Downloads</h2><button className="icon-button small" title="Close downloads" onClick={() => setSidebarMode('tabs')}><Icon name="close" /></button></div>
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
          <div className="panel-heading"><h2>Archive</h2><button className="icon-button small" title="Close archive" onClick={() => setSidebarMode('tabs')}><Icon name="close" /></button></div>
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
          <button className="icon-button small" title="Create space" onClick={newSpace}><Icon name="plus" /></button>
        </nav>
        <button className={`icon-button ${sidebarMode === 'history' ? 'selected' : ''}`} title="History" onClick={() => toggleSidebarPanel('history')}><Icon name="clock" /></button>
        <button className={`icon-button ${sidebarMode === 'downloads' ? 'selected' : ''} ${downloading ? 'busy' : ''}`} title="Downloads" onClick={() => toggleSidebarPanel('downloads')}><Icon name="download" /></button>
        <button className={`icon-button ${sidebarMode === 'archive' ? 'selected' : ''}`} title="Archived tabs" onClick={() => toggleSidebarPanel('archive')}><Icon name="archive" /></button>
      </footer>
    </aside>
    <section className={`browser-area ${findOpen ? 'finding' : ''}`}>
      <header className="toolbar">
        <button className="icon-button" title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'} aria-expanded={sidebarOpen} aria-controls="browser-sidebar" onClick={() => setSidebarOpen(open => !open)}>
          <Icon name={sidebarOpen ? 'sidebar' : 'sidebarClosed'} size={18} />
        </button>
        <button className="icon-button" title="Back" disabled={!state.canGoBack} onClick={() => window.northstar.goBack()}><Icon name="left" size={18} /></button>
        <button className="icon-button" title="Forward" disabled={!state.canGoForward} onClick={() => window.northstar.goForward()}><Icon name="right" size={18} /></button>
        <button className="icon-button" title="Reload" onClick={() => window.northstar.reload()}>{state.loading ? <Loader /> : <Icon name="reload" size={18} />}</button>
        {commandOpen ? <form className="location-pill command-bar" onSubmit={submitCommand}>
          <Icon name="search" />
          <input ref={commandRef} autoFocus aria-label="Address or search" placeholder="Search or enter an address" spellCheck={false} autoComplete="off"
            value={command} onChange={event => setCommand(event.target.value)} onBlur={() => setCommandOpen(false)}
            onKeyDown={event => { if (event.key === 'Escape') { setCommandOpen(false); window.northstar.focusPage(); } }} />
        </form> : <button className="location-pill" title="Edit address" onClick={() => {
          setCommand(address); setCommandOpen(true); requestAnimationFrame(() => commandRef.current?.select());
        }}>
          <Icon name={address ? 'globe' : 'search'} /><span>{address || 'Search or enter an address'}</span><kbd>⌘L</kbd>
        </button>}
        {!sidebarOpen && <button className="icon-button" title="New tab" onClick={() => window.northstar.createTab()}><Icon name="plus" size={18} /></button>}
        {!sidebarOpen && downloading && <button className="icon-button busy" title="Downloads" onClick={() => toggleSidebarPanel('downloads')}><Icon name="download" size={18} /></button>}
        {state.zoomFactor !== 1 && <div className="zoom-controls">
          <button disabled={state.zoomFactor <= 0.5} title="Zoom out" onClick={() => window.northstar.setZoom('out')}><Icon name="minus" /></button>
          <button title="Reset zoom for all pages and the sidebar" onClick={() => window.northstar.setZoom('reset')}>{Math.round(state.zoomFactor * 100)}%</button>
          <button disabled={state.zoomFactor >= 2} title="Zoom in" onClick={() => window.northstar.setZoom('in')}><Icon name="plus" /></button>
        </div>}
        <button className={`icon-button ${findOpen ? 'selected' : ''}`} title="Find in page" onClick={() => { setFindOpen(true); requestAnimationFrame(() => findRef.current?.select()); }}><Icon name="search" size={18} /></button>
        <button className={`icon-button ${state.splitTabId ? 'selected' : ''}`} disabled={!state.splitTabId && !splitCandidate} title={state.splitTabId ? 'Close split view' : 'Split with another tab'} onClick={() => state.splitTabId ? window.northstar.closeSplit() : splitCandidate && window.northstar.openSplit(splitCandidate.id)}><Icon name="split" size={18} /></button>
        <button className={`icon-button ${state.miniPlayerEnabled ? 'selected' : ''} ${state.miniPlayerTabId ? 'busy' : ''}`} title={`Automatic mini-player: ${state.miniPlayerEnabled ? 'On' : 'Off'}`} aria-pressed={state.miniPlayerEnabled} onClick={toggleMiniPlayer}><Icon name="miniPlayer" size={18} /></button>
        {notice && <div className="toast" role="status">{notice}</div>}
      </header>
      {findOpen && <form className="find-bar" onSubmit={(event) => { event.preventDefault(); void window.northstar.findInPage(findText, true, true); }}>
        <Icon name="search" />
        <input ref={findRef} autoFocus value={findText} onChange={(event) => { const value = event.target.value; setFindText(value); void window.northstar.findInPage(value); }} onKeyDown={(event) => {
          if (event.key === 'Escape') closeFind();
          if (event.key === 'Enter') { event.preventDefault(); void window.northstar.findInPage(findText, true, !event.shiftKey); }
        }} placeholder="Find in page" />
        <span className="find-count">{state.findResult?.matches ? `${state.findResult.activeMatchOrdinal} of ${state.findResult.matches}` : findText ? 'No matches' : ''}</span>
        <button type="button" title="Previous match" onClick={() => window.northstar.findInPage(findText, true, false)}><Icon name="chevronUp" /></button>
        <button type="button" title="Next match" onClick={() => window.northstar.findInPage(findText, true, true)}><Icon name="chevronDown" /></button>
        <button type="button" title="Close find" onClick={closeFind}><Icon name="close" /></button>
      </form>}
      <div className="web-content" ref={contentRef}><BlockField seed={state.activeSpaceId} theme={theme} /></div>
    </section>
    {editingSpace && themeEdit && <SpaceThemeEditor key={editingSpace.id} seed={editingSpace.id} glyph={glyphs.get(editingSpace.id)} name={editingSpace.name} draft={themeEdit.draft}
      onChange={draft => setThemeEdit({ id: editingSpace.id, draft })}
      onSave={() => window.northstar.saveSpaceTheme(editingSpace.id, themeEdit.draft)}
      onClose={() => setThemeEdit(null)} />}
    {nameRequest && <NameDialog request={nameRequest} onClose={() => setNameRequest(null)} />}
  </main>;
}
