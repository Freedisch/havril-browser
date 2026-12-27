import type { SpaceTheme } from './space-theme';
import type { BrowserTab } from './types';

export type ShellCommand = 'folder' | 'space' | 'history' | 'downloads' | 'archive' | 'passwords' | 'settings' | 'import';
export type PaletteCommand = ShellCommand | 'devtools';
export type PaletteAction =
  | { kind: 'command'; command: PaletteCommand }
  | { kind: 'open'; input: string; split: boolean }
  | { kind: 'switch'; id: string; split: boolean };

export interface PaletteData {
  tabs: BrowserTab[];
  activeTabId?: string;
  focusedTabId?: string;
  sidebarWidth: number;
  theme: SpaceTheme;
}

export function paletteTabs(tabs: BrowserTab[], spaceId: string) {
  return tabs.filter(tab => tab.spaceId === spaceId && !tab.archived && /^https?:\/\//i.test(tab.url) && URL.canParse(tab.url))
    .sort((a, b) => b.lastActiveAt - a.lastActiveAt);
}

export function recentTabs({ tabs, focusedTabId }: PaletteData, query: string) {
  const words = query.trim().toLowerCase().split(/\s+/);
  return tabs.filter(tab => {
    if (tab.id === focusedTabId) return false;
    const label = (tab.title + ' ' + tab.url).toLowerCase();
    return words.every(word => label.includes(word));
  }).slice(0, 5);
}
