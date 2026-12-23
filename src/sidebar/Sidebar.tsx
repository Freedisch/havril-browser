import { useMemo, useRef } from 'react';
import type { SidebarRequest, SidebarUi } from '@shared/sidebar-peek';
import { spaceVariables } from '@shared/space-look';
import { defaultTheme } from '@shared/space-theme';
import type { BrowserState, Folder } from '@shared/types';
import { GlyphMark } from '../components/Blocks';
import { Icon } from '../components/icons';
import { draggedTab } from './drag';
import { SidebarTree } from './FolderTree';
import { useGlyphs } from './hooks';
import { useSidebarMotion } from './motion';
import { CredentialCard, ImportOfferCard } from './CredentialCard';
import { ArchivePanel, DownloadsPanel, HistoryPanel, PermissionCard } from './Panels';
import { PasswordsPanel } from './PasswordsPanel';
import { useSpaceSwipe } from './spaceSwipe';
import { FavoriteTile } from './TabItems';

function SectionToggle({ label, controls, open, onToggle }: { label: string; controls: string; open: boolean; onToggle(): void }) {
  return <button className="section-label" aria-expanded={open} aria-controls={controls} onClick={onToggle}>
    <Icon name={open ? 'chevronDown' : 'chevronRight'} />{label}
  </button>;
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

  const togglePanel = (panel: 'history' | 'downloads' | 'archive' | 'passwords') => updateUi({ mode: mode === panel ? 'tabs' : panel });
  const closePanel = () => updateUi({ mode: 'tabs' });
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
      </> : mode === 'history' ? <HistoryPanel state={state} onClose={closePanel} />
      : mode === 'downloads' ? <DownloadsPanel state={state} onClose={closePanel} />
      : mode === 'passwords' ? <PasswordsPanel onClose={closePanel} />
      : <ArchivePanel state={state} onClose={closePanel} />}
    </div>

    {state.permissionRequest && <PermissionCard request={state.permissionRequest} />}
    {state.credentialPrompt && <CredentialCard key={state.credentialPrompt.id} prompt={state.credentialPrompt} />}
    {!state.credentialPrompt && state.importOffer && <ImportOfferCard sources={state.importOffer} />}

    <footer className="sidebar-footer">
      <nav className="spaces" aria-label="Spaces">
        {state.spaces.map((space) => <button key={space.id} title={space.name} aria-label={space.name} aria-current={space.id === state.activeSpaceId || undefined} className="space-mark" style={spaceVariables(space.theme ?? defaultTheme(space.color)) as React.CSSProperties} onClick={() => window.northstar.selectSpace(space.id)} onContextMenu={(event) => { event.preventDefault(); window.northstar.showSpaceActions(space.id); }}><GlyphMark glyph={glyphs.get(space.id)} height={20} /></button>)}
        <button className="icon-button small" title="Create space" onClick={() => onRequest({ kind: 'new-space' })}><Icon name="plus" /></button>
      </nav>
      <button className={`icon-button ${mode === 'history' ? 'selected' : ''}`} title="History" onClick={() => togglePanel('history')}><Icon name="clock" /></button>
      <button className={`icon-button ${mode === 'downloads' ? 'selected' : ''} ${downloading ? 'busy' : ''}`} title="Downloads" onClick={() => togglePanel('downloads')}><Icon name="download" /></button>
      <button className={`icon-button ${mode === 'archive' ? 'selected' : ''}`} title="Archived tabs" onClick={() => togglePanel('archive')}><Icon name="archive" /></button>
      <button className={`icon-button ${mode === 'passwords' ? 'selected' : ''}`} title="Passwords" onClick={() => togglePanel('passwords')}><Icon name="key" /></button>
      <button className="icon-button" title="Settings" onClick={() => window.northstar.openSettings()}><Icon name="gear" /></button>
    </footer>
  </aside>
}
