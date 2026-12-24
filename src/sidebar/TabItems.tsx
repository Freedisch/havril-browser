import type { BrowserTab } from '@shared/types';
import { ContextMenu, useContextMenu, type MenuItem } from '../components/ContextMenu';
import { Favicon } from '../components/Favicon';
import { Icon } from '../components/icons';
import { beginTabDrag, draggedTab, useDropMark } from './drag';

export type OrganizeTab = (tabId: string, folderId: string | null, beforeTabId?: string, favorite?: boolean, pinned?: boolean) => void;

interface TabRowProps {
  tab: BrowserTab;
  active: boolean;
  split?: boolean;
  folderId?: string | null;
  targetPinned?: boolean;
  onOrganize: OrganizeTab;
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

export function TabRow({ tab, active, split = false, folderId = null, targetPinned, onOrganize }: TabRowProps) {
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
    {/* One slip closes a tab, so it goes to the archive. The menu on right-click can close it for good. */}
    <button className="tab-actions" title="Close tab" onClick={(event) => { event.stopPropagation(); void window.northstar.archiveTab(tab.id); }}><Icon name="close" /></button>
    {menu.anchor && <ContextMenu anchor={menu.anchor} label={tab.title || 'New Tab'} items={tabActions(tab)} onClose={menu.close} />}
  </div>;
}

export function FavoriteTile({ tab, active, split, onOrganize }: { tab: BrowserTab; active: boolean; split: boolean; onOrganize: OrganizeTab }) {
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
