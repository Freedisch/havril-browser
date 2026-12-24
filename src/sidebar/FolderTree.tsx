import type { BrowserTab, Folder } from '@shared/types';
import { ContextMenu, useContextMenu } from '../components/ContextMenu';
import { Icon } from '../components/icons';
import { draggedTab, useDropMark } from './drag';
import { TabRow, type OrganizeTab } from './TabItems';

interface FolderGroupProps {
  folder: Folder;
  folders: Folder[];
  tabs: BrowserTab[];
  focusedTabId?: string;
  splitTabId?: string;
  openFolders: Record<string, boolean>;
  onToggle(id: string): void;
  onOrganize: OrganizeTab;
  onRename(folder: Folder): void;
  onDelete(folder: Folder): void;
  onCreateChild(folder: Folder): void;
}

function FolderGroup({ folder, folders, tabs, focusedTabId, splitTabId, openFolders, onToggle, onOrganize, onRename, onDelete, onCreateChild }: FolderGroupProps) {
  const menu = useContextMenu();
  const dropMark = useDropMark();
  const open = Boolean(openFolders[folder.id]);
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

export function SidebarTree({ pinned, folders, tabs, focusedTabId, splitTabId, openFolders, onToggle, onOrganize, onRename, onDelete, onCreateChild }: Omit<FolderGroupProps, 'folder'> & { pinned: boolean }) {
  const entries = [
    ...tabs.filter((tab) => !tab.favorite && !tab.folderId && tab.pinned === pinned).map((tab) => ({ kind: 'tab' as const, position: tab.position, tab })),
    ...folders.filter((folder) => !folder.parentId && folder.pinned === pinned).map((folder) => ({ kind: 'folder' as const, position: folder.position, folder }))
  ].sort((left, right) => left.position - right.position || left.kind.localeCompare(right.kind));

  return <>{entries.map((entry) => entry.kind === 'tab'
    ? <TabRow key={entry.tab.id} tab={entry.tab} active={entry.tab.id === focusedTabId} split={entry.tab.id === splitTabId} targetPinned={pinned} onOrganize={onOrganize} />
    : <FolderGroup key={entry.folder.id} folder={entry.folder} folders={folders} tabs={tabs} focusedTabId={focusedTabId} splitTabId={splitTabId} openFolders={openFolders} onToggle={onToggle} onOrganize={onOrganize} onRename={onRename} onDelete={onDelete} onCreateChild={onCreateChild} />)}</>;
}
