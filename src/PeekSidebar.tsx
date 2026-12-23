import { useEffect, useState, type CSSProperties } from 'react';
import { PEEK_SLIDE_DURATION } from '../electron/sidebar-peek';
import { spaceVariables } from '../electron/space-look';
import { defaultTheme } from '../electron/space-theme';
import { initialState } from './App';
import { Sidebar, useSidebarUi } from './Sidebar';

/** The hidden sidebar's stand-in: its own view above the web pages, which slides over them without moving them. */
export function PeekSidebar() {
  const [state, setState] = useState(initialState);
  const [peek, setPeek] = useState({ open: false, slide: true });
  const [ui, updateUi] = useSidebarUi();
  useEffect(() => {
    void window.northstar.getState().then(setState);
    return window.northstar.onState(setState);
  }, []);
  useEffect(() => {
    let frame = 0;
    const stop = window.northstar.onSidebarPeek((open, slide) => {
      cancelAnimationFrame(frame);
      if (!open) { setPeek({ open, slide }); return; }
      // This view does not draw while hidden. Let it draw the sidebar out of sight first, or there is nothing to slide from.
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => setPeek({ open, slide })); });
    });
    return () => { cancelAnimationFrame(frame); stop(); };
  }, []);
  const space = state.spaces.find((candidate) => candidate.id === state.activeSpaceId);
  const theme = space?.theme ?? defaultTheme(space?.color ?? '#9b8afb');
  const style = { ...spaceVariables(theme), '--sidebar-zoom': state.zoomFactor, '--peek-duration': `${PEEK_SLIDE_DURATION}ms` } as CSSProperties;
  return <main className="app-shell peek-shell" data-peeking={peek.open || undefined} data-instant={!peek.slide || undefined} data-appearance={theme.appearance} style={style}>
    <Sidebar state={state} ui={ui} updateUi={updateUi} onRequest={window.northstar.sendSidebarRequest} />
  </main>;
}
