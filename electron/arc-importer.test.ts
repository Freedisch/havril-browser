import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArcSidebar } from './arc-importer';

test('imports Arc spaces, nested tabs, pinned state, and Foundation dates', () => {
  const archive = {
    sidebar: { containers: [
      { global: {} },
      {
        spaces: ['space-1', {
          id: 'space-1', title: 'Personal', profile: { default: {} }, containerIDs: ['legacy-a', 'pinned-root', 'legacy-b', 'unpinned-root'],
          newContainerIDs: [{ unpinned: {} }, 'unpinned-root', { pinned: {} }, 'pinned-root']
        }],
        items: [
          'folder-1', { id: 'folder-1', parentID: 'pinned-root', title: 'Research', childrenIds: ['tab-1'], data: {} },
          'tab-1', { id: 'tab-1', parentID: 'folder-1', title: 'Example', data: { tab: { savedURL: 'https://example.com', savedTitle: 'Example', timeLastActiveAt: 800_000_000 } } },
          'tab-2', { id: 'tab-2', parentID: 'unpinned-root', title: 'Search', data: { tab: { savedURL: 'https://example.org', savedTitle: 'Search', timeLastActiveAt: 810_000_000 } } },
          'favorite', { id: 'favorite', parentID: 'favorite-root', title: 'Favorite', data: { tab: { savedURL: 'https://favorite.example', savedTitle: 'Favorite', timeLastActiveAt: 810_000_000 } } },
          'internal', { id: 'internal', parentID: 'unpinned-root', title: 'Settings', data: { tab: { savedURL: 'arc://settings', savedTitle: 'Settings' } } }
        ], topAppsContainerIDs: [{ default: {} }, 'favorite-root']
      }
    ] }
  };

  const spaces = parseArcSidebar(archive);
  assert.equal(spaces.length, 1);
  assert.equal(spaces[0].name, 'Personal');
  assert.equal(spaces[0].tabs.length, 3);
  assert.equal(spaces[0].tabs[0].pinned, true);
  assert.equal(spaces[0].tabs[0].folderName, 'Research');
  assert.equal(spaces[0].tabs[1].pinned, false);
  assert.equal(spaces[0].tabs[2].favorite, true);
  assert.equal(spaces[0].tabs[0].lastActiveAt, 1_778_307_200_000);
});

test('rejects unrelated JSON', () => {
  assert.throws(() => parseArcSidebar({ hello: 'world' }), /recognizable Arc sidebar/);
});
