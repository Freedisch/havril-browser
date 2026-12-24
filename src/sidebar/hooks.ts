import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SidebarUi } from '@shared/sidebar-peek';
import { spaceGlyphs } from '@shared/space-look';
import type { Space } from '@shared/types';

/** What is open in the sidebar. The shell's sidebar and the one that slides over pages keep each other up to date. */
export function useSidebarUi() {
  const [ui, setUi] = useState<SidebarUi>({ mode: 'tabs', pinnedOpen: false, favoritesOpen: false, openFolders: {} });
  const latest = useRef(ui);
  useEffect(() => window.northstar.onSidebarUi((next) => { latest.current = next; setUi(next); }), []);
  const updateUi = useCallback((change: Partial<SidebarUi>) => {
    latest.current = { ...latest.current, ...change, openFolders: { ...latest.current.openFolders, ...change.openFolders } };
    setUi(latest.current);
    window.northstar.syncSidebarUi(latest.current);
  }, []);
  return [ui, updateUi] as const;
}

export function useGlyphs(spaces: Space[]) {
  const spaceIds = spaces.map((space) => space.id).join(' ');
  return useMemo(() => spaceGlyphs(spaceIds.split(' ')), [spaceIds]);
}
