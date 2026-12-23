import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultTheme } from './space-theme';
import { paletteTabs, recentTabs } from './tab-palette';
import type { BrowserTab } from './types';

function tab(id: number, overrides: Partial<BrowserTab> = {}): BrowserTab {
  return {
    id: String(id), title: 'Reading list ' + id, url: 'https://example.com/articles/' + id,
    spaceId: 'home', lastActiveAt: id, createdAt: id, position: id,
    pinned: false, favorite: false, archived: false, ...overrides
  };
}

test('the palette only suggests open web pages from the current Space, most recent first', () => {
  const tabs = [
    tab(1), tab(2, { spaceId: 'work' }), tab(3, { archived: true }), tab(4, { pinned: true }),
    tab(5, { url: 'data:text/html,New Tab' }), tab(6, { url: 'https://' })
  ];
  assert.deepEqual(paletteTabs(tabs, 'home').map(item => item.id), ['4', '1']);
});

test('recent tabs exclude the focused pane and filter title and URL before limiting the list', () => {
  const tabs = Array.from({ length: 8 }, (_, index) => tab(index));
  const data = {
    tabs: paletteTabs(tabs, 'home'), focusedTabId: '6', activeTabId: '7',
    sidebarWidth: 292, theme: defaultTheme('#557799')
  };
  assert.deepEqual(recentTabs(data, '').map(item => item.id), ['7', '5', '4', '3', '2']);
  assert.deepEqual(recentTabs(data, '  READING   articles/0 ').map(item => item.id), ['0']);
  assert.deepEqual(recentTabs(data, 'absent'), []);
});
