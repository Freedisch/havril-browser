import test from 'node:test';
import assert from 'node:assert/strict';
import { parseArcSidebar } from './arc-importer';

test('preserves Arc folder hierarchy, child order, roots, duplicates, and space color', () => {
  const archive = {
    sidebar: { containers: [
      { global: {} },
      {
        spaces: ['space-1', {
          id: 'space-1', title: 'Personal', profile: { custom: { id: 'profile-1', name: 'Profile' } }, containerIDs: ['legacy-a', 'pinned-root', 'legacy-b', 'unpinned-root'],
          newContainerIDs: [{ unpinned: {} }, 'unpinned-root', { pinned: {} }, 'pinned-root'],
          customInfo: { windowTheme: { primaryColorPalette: { midTone: { red: 0.5, green: 0.25, blue: 1, alpha: 1, colorSpace: 'displayP3' } } } }
        }],
        items: [
          'pinned-root', { id: 'pinned-root', childrenIds: ['root-tab', 'folder-1', 'empty-folder'], data: { itemContainer: { containerType: { pinned: {} } } } },
          'unpinned-root', { id: 'unpinned-root', childrenIds: ['today-tab', 'internal'], data: { itemContainer: { containerType: { unpinned: {} } } } },
          'favorite-root', { id: 'favorite-root', childrenIds: ['favorite'], data: { itemContainer: { containerType: { topApps: {} } } } },
          'folder-1', { id: 'folder-1', parentID: 'pinned-root', title: 'Research', childrenIds: ['nested-folder', 'split-1'], data: { list: {} } },
          'nested-folder', { id: 'nested-folder', parentID: 'folder-1', title: 'Sources', childrenIds: ['nested-tab'], data: { list: {} } },
          'empty-folder', { id: 'empty-folder', parentID: 'pinned-root', title: 'Empty', childrenIds: [], data: {} },
          'split-1', { id: 'split-1', parentID: 'folder-1', title: 'Split', childrenIds: ['split-tab-a', 'split-tab-b'], data: { splitView: {} } },
          'root-tab', { id: 'root-tab', parentID: 'pinned-root', title: 'Root', childrenIds: [], data: { tab: { savedURL: 'https://duplicate.example', savedTitle: 'Duplicate', timeLastActiveAt: 800_000_000 } } },
          'nested-tab', { id: 'nested-tab', parentID: 'nested-folder', title: 'Nested', childrenIds: [], data: { tab: { savedURL: 'https://duplicate.example', savedTitle: 'Duplicate', timeLastActiveAt: 800_000_000 } } },
          'split-tab-a', { id: 'split-tab-a', parentID: 'split-1', title: 'Left', childrenIds: [], data: { tab: { savedURL: 'https://left.example', savedTitle: 'Left' } } },
          'split-tab-b', { id: 'split-tab-b', parentID: 'split-1', title: 'Right', childrenIds: [], data: { tab: { savedURL: 'https://right.example', savedTitle: 'Right' } } },
          'today-tab', { id: 'today-tab', parentID: 'unpinned-root', title: 'Today', childrenIds: [], data: { tab: { savedURL: 'https://today.example', savedTitle: 'Today' } } },
          'favorite', { id: 'favorite', parentID: 'favorite-root', title: 'Favorite', childrenIds: [], data: { tab: { savedURL: 'https://favorite.example', savedTitle: 'Favorite' } } },
          'internal', { id: 'internal', parentID: 'unpinned-root', title: 'Settings', childrenIds: [], data: { tab: { savedURL: 'arc://settings', savedTitle: 'Settings' } } }
        ],
        topAppsContainerIDs: [{ custom: { name: 'Profile', id: 'profile-1' } }, 'favorite-root']
      }
    ] }
  };

  const spaces = parseArcSidebar(archive);
  assert.equal(spaces.length, 1);
  assert.equal(spaces[0].name, 'Personal');
  assert.equal(spaces[0].color, '#8040ff');
  assert.deepEqual(spaces[0].folders.map((folder) => ({ id: folder.sourceId, parent: folder.parentSourceId, position: folder.position })), [
    { id: 'folder-1', parent: undefined, position: 1 },
    { id: 'nested-folder', parent: 'folder-1', position: 0 },
    { id: 'empty-folder', parent: undefined, position: 2 }
  ]);
  assert.equal(spaces[0].tabs.length, 6);
  assert.equal(spaces[0].tabs.filter((tab) => tab.url === 'https://duplicate.example/').length, 2);
  assert.deepEqual(spaces[0].tabs.filter((tab) => tab.folderSourceId === 'folder-1').map((tab) => [tab.title, tab.position]), [['Left', 1], ['Right', 2]]);
  assert.equal(spaces[0].tabs.find((tab) => tab.title === 'Today')?.pinned, false);
  assert.equal(spaces[0].tabs.find((tab) => tab.title === 'Favorite')?.favorite, true);
  assert.equal(spaces[0].tabs.find((tab) => tab.title === 'Duplicate')?.lastActiveAt, 1_778_307_200_000);
});

test('rejects unrelated JSON', () => {
  assert.throws(() => parseArcSidebar({ hello: 'world' }), /recognizable Arc sidebar/);
});
