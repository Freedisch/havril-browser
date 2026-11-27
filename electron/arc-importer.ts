export interface ImportedArcTab {
  title: string;
  url: string;
  pinned: boolean;
  favorite: boolean;
  folderName?: string;
  lastActiveAt: number;
}

export interface ImportedArcSpace {
  name: string;
  tabs: ImportedArcTab[];
}

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as UnknownRecord : undefined;
}

function records(value: unknown): UnknownRecord[] {
  return Array.isArray(value) ? value.map(record).filter((item): item is UnknownRecord => Boolean(item)) : [];
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function importedURL(value: unknown) {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) ? url.toString() : undefined;
  } catch { return undefined; }
}

export function parseArcSidebar(input: unknown): ImportedArcSpace[] {
  const root = record(input);
  const sidebar = record(root?.sidebar);
  const containers = records(sidebar?.containers);
  const container = containers.find((candidate) => Array.isArray(candidate.spaces) && Array.isArray(candidate.items));
  if (!container) throw new Error('This file does not contain a recognizable Arc sidebar.');

  const spaces = records(container.spaces);
  const items = records(container.items);
  const itemsById = new Map(items.flatMap((item) => typeof item.id === 'string' ? [[item.id, item] as const] : []));
  const topApps = Array.isArray(container.topAppsContainerIDs) ? container.topAppsContainerIDs : [];

  return spaces.map((space, spaceIndex) => {
    const containerIDs = new Set(strings(space.containerIDs));
    let favoriteRoot: string | undefined;
    for (let index = 0; index < topApps.length - 1; index += 2) {
      if (JSON.stringify(topApps[index]) === JSON.stringify(space.profile) && typeof topApps[index + 1] === 'string') favoriteRoot = topApps[index + 1] as string;
    }
    if (favoriteRoot) containerIDs.add(favoriteRoot);
    const typedContainers = Array.isArray(space.newContainerIDs) ? space.newContainerIDs : [];
    const pinnedRoots = new Set<string>();
    const unpinnedRoots = new Set<string>();
    for (let index = 0; index < typedContainers.length - 1; index += 2) {
      const kind = record(typedContainers[index]);
      const id = typedContainers[index + 1];
      if (typeof id !== 'string') continue;
      if (kind && 'pinned' in kind) pinnedRoots.add(id);
      if (kind && 'unpinned' in kind) unpinnedRoots.add(id);
    }

    const findRoot = (item: UnknownRecord) => {
      let parent = typeof item.parentID === 'string' ? item.parentID : undefined;
      const visited = new Set<string>();
      while (parent && !visited.has(parent)) {
        if (containerIDs.has(parent)) return parent;
        visited.add(parent);
        const parentItem = itemsById.get(parent);
        parent = typeof parentItem?.parentID === 'string' ? parentItem.parentID : undefined;
      }
      return undefined;
    };

    const findFolderName = (item: UnknownRecord, rootID: string) => {
      let parent = typeof item.parentID === 'string' ? item.parentID : undefined;
      const visited = new Set<string>();
      while (parent && parent !== rootID && !visited.has(parent)) {
        visited.add(parent);
        const parentItem = itemsById.get(parent);
        if (!parentItem) break;
        const parentData = record(parentItem.data);
        if (!record(parentData?.tab) && typeof parentItem.title === 'string' && parentItem.title.trim()) return parentItem.title.trim();
        parent = typeof parentItem.parentID === 'string' ? parentItem.parentID : undefined;
      }
      return undefined;
    };

    const tabs = items.flatMap((item): ImportedArcTab[] => {
      const rootID = findRoot(item);
      if (!rootID) return [];
      const tab = record(record(item.data)?.tab);
      const url = importedURL(tab?.savedURL);
      if (!url) return [];
      const title = typeof tab?.savedTitle === 'string' && tab.savedTitle.trim()
        ? tab.savedTitle.trim() : typeof item.title === 'string' ? item.title : url;
      // Arc persists Foundation reference dates (seconds since 2001-01-01).
      const lastActiveAt = typeof tab?.timeLastActiveAt === 'number'
        ? Math.round((tab.timeLastActiveAt + 978_307_200) * 1000) : Date.now();
      const favorite = rootID === favoriteRoot;
      const pinned = !favorite && (pinnedRoots.has(rootID) || (!unpinnedRoots.has(rootID) && [...containerIDs].indexOf(rootID) !== 3));
      return [{ title, url, pinned, favorite, folderName: favorite ? undefined : findFolderName(item, rootID), lastActiveAt }];
    });

    return {
      name: typeof space.title === 'string' && space.title.trim() ? space.title.trim() : `Arc Space ${spaceIndex + 1}`,
      tabs: [...new Map(tabs.map((tab) => [`${tab.url}\0${tab.title}`, tab])).values()]
    };
  }).filter((space) => space.tabs.length > 0);
}
