import { useEffect, useState } from 'react';
import type { BrowserState } from '@shared/types';

/** What a renderer shows before the main process answers. */
export const initialState: BrowserState = {
  spaces: [], tabs: [], archivedTabs: [], folders: [], history: [], downloads: [], activeSpaceId: '',
  canGoBack: false, canGoForward: false, loading: false, zoomFactor: 1, miniPlayerEnabled: true,
  adBlock: { enabled: true, host: '', active: false, blocked: 0 }
};

/** The browser's state, kept current by the main process. */
export function useBrowserState() {
  const [state, setState] = useState(initialState);
  useEffect(() => {
    void window.northstar.getState().then(setState);
    return window.northstar.onState(setState);
  }, []);
  return state;
}
