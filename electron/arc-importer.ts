export interface ImportedArcFolder {
  sourceId: string;
  name: string;
  parentSourceId?: string;
  pinned: boolean;
  position: number;
}

export interface ImportedArcTab {
  title: string;
  url: string;
  pinned: boolean;
  favorite: boolean;
  folderSourceId?: string;
  position: number;
  lastActiveAt: number;
}

export interface ImportedArcSpace {
  name: string;
  color?: string;
  folders: ImportedArcFolder[];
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

function canonicalValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalValue);
  const object = record(value);
  if (!object) return value;
  return Object.fromEntries(Object.keys(object).sort().map((key) => [key, canonicalValue(object[key])]));
}

function profilesMatch(left: unknown, right: unknown) {
  return JSON.stringify(canonicalValue(left)) === JSON.stringify(canonicalValue(right));
}

function importedColor(space: UnknownRecord) {
  const customInfo = record(space.customInfo);
  const theme = record(customInfo?.windowTheme);
  const palette = record(theme?.primaryColorPalette);
  const midTone = record(palette?.midTone);
  if (!midTone) return undefined;
  const components = ['red', 'green', 'blue'].map((key) => midTone[key]);
  if (!components.every((component): component is number => typeof component === 'number' && Number.isFinite(component))) return undefined;
  const bytes = components.map((component) => Math.round(Math.max(0, Math.min(255, component <= 1 ? component * 255 : component))));
  return `#${bytes.map((component) => component.toString(16).padStart(2, '0')).join('')}`;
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

  const childrenFor = (parentId: string) => {
    const parent = itemsById.get(parentId);
    const explicit = strings(parent?.childrenIds);
    if (explicit.length > 0) return explicit;
    return items.flatMap((item) => item.parentID === parentId && typeof item.id === 'string' ? [item.id] : []);
  };

  return spaces.map((space, spaceIndex): ImportedArcSpace => {
    const typedRoots = new Map<string, string>();
    const typedContainers = Array.isArray(space.newContainerIDs) ? space.newContainerIDs : [];
    for (let index = 0; index < typedContainers.length - 1; index += 2) {
      const kind = record(typedContainers[index]);
      const id = typedContainers[index + 1];
      if (typeof id !== 'string' || !kind) continue;
      if ('pinned' in kind) typedRoots.set('pinned', id);
      if ('unpinned' in kind) typedRoots.set('unpinned', id);
    }

    const containerIDs = strings(space.containerIDs);
    const pinnedRoot = typedRoots.get('pinned') ?? containerIDs[1];
    const unpinnedRoot = typedRoots.get('unpinned') ?? containerIDs[3];
    let favoriteRoot: string | undefined;
    for (let index = 0; index < topApps.length - 1; index += 2) {
      if (profilesMatch(topApps[index], space.profile) && typeof topApps[index + 1] === 'string') favoriteRoot = topApps[index + 1] as string;
    }

    const folders: ImportedArcFolder[] = [];
    const tabs: ImportedArcTab[] = [];
    const visited = new Set<string>();

    const walkSiblings = (ids: string[], parentSourceId: string | undefined, classification: { pinned: boolean; favorite: boolean }) => {
      let position = 0;
      const visit = (id: string) => {
        if (visited.has(id)) return;
        const item = itemsById.get(id);
        if (!item) return;
        visited.add(id);
        const data = record(item.data);
        const list = record(data?.list);
        const tab = record(data?.tab);
        const legacyFolder = !tab && !record(data?.itemContainer) && !record(data?.splitView) && !record(data?.easel)
          && typeof item.title === 'string' && item.title.trim().length > 0;

        if (list || legacyFolder) {
          const pinned = classification.pinned || classification.favorite;
          folders.push({
            sourceId: id,
            name: typeof item.title === 'string' && item.title.trim() ? item.title.trim() : 'Untitled Folder',
            parentSourceId,
            pinned,
            position: position++
          });
          walkSiblings(childrenFor(id), id, { pinned, favorite: false });
          return;
        }

        if (tab) {
          const url = importedURL(tab.savedURL);
          if (!url) return;
          const title = typeof tab.savedTitle === 'string' && tab.savedTitle.trim()
            ? tab.savedTitle.trim() : typeof item.title === 'string' && item.title.trim() ? item.title.trim() : url;
          const lastActiveAt = typeof tab.timeLastActiveAt === 'number'
            ? Math.round((tab.timeLastActiveAt + 978_307_200) * 1000) : Date.now();
          tabs.push({ title, url, pinned: classification.pinned && !classification.favorite, favorite: classification.favorite, folderSourceId: parentSourceId, position: position++, lastActiveAt });
          return;
        }

        // Split views and unsupported Arc item wrappers are transparent. Their
        // supported descendants keep the wrapper's exact position in the tree.
        for (const childId of childrenFor(id)) visit(childId);
      };
      for (const id of ids) visit(id);
    };

    const roots = [
      favoriteRoot ? { id: favoriteRoot, pinned: false, favorite: true } : undefined,
      pinnedRoot ? { id: pinnedRoot, pinned: true, favorite: false } : undefined,
      unpinnedRoot ? { id: unpinnedRoot, pinned: false, favorite: false } : undefined
    ].filter((entry): entry is { id: string; pinned: boolean; favorite: boolean } => Boolean(entry));

    for (const entry of roots) walkSiblings(childrenFor(entry.id), undefined, entry);

    // Older Arc archives can contain additional legacy roots. Import any
    // supported descendants not already represented by the typed roots.
    for (const [index, id] of containerIDs.entries()) {
      if (roots.some((rootEntry) => rootEntry.id === id)) continue;
      const children = childrenFor(id).filter((childId) => !visited.has(childId));
      if (children.length > 0) walkSiblings(children, undefined, { pinned: index !== 3, favorite: false });
    }

    return {
      name: typeof space.title === 'string' && space.title.trim() ? space.title.trim() : `Arc Space ${spaceIndex + 1}`,
      color: importedColor(space),
      folders,
      tabs
    };
  }).filter((space) => space.folders.length > 0 || space.tabs.length > 0);
}
