import { TOOLBAR_BOTTOM } from './layout';

/** While the sidebar is hidden, moving the pointer to the window's left edge shows it until the pointer leaves. */
export const PEEK_OPEN_DELAY = 80;
export const PEEK_CLOSE_DELAY = 250;
export const PEEK_SLIDE_DURATION = 200;
const EDGE = 12;
const LEAVE_MARGIN = 16;
/** A quick move to the edge often ends just outside the window. */
const OVERSHOOT = 40;

interface Point { x: number; y: number }
/** The window's content area on screen. */
interface Frame { x: number; y: number; height: number }

/** What is open in the sidebar, shared by the shell and the peeking sidebar. */
export interface SidebarUi {
  mode: 'tabs' | 'history' | 'downloads' | 'archive' | 'passwords';
  pinnedOpen: boolean;
  favoritesOpen: boolean;
  /** Folders start closed: one missing here has not been opened. */
  openFolders: Record<string, boolean>;
}

interface NamedFolder { id: string; name: string }
/** Something the shell must ask a name for. */
export type SidebarRequest =
  | { kind: 'new-space' }
  | { kind: 'new-folder'; parent?: NamedFolder }
  | { kind: 'rename-folder'; folder: NamedFolder };

/** `width` is the sidebar's while it shows. */
export function pointerHoldsSidebar(pointer: Point, frame: Frame, width: number, peeking: boolean) {
  const x = pointer.x - frame.x;
  const y = pointer.y - frame.y;
  // The toolbar's own left edge holds the window controls, so it keeps the sidebar showing but does not open it.
  const top = peeking ? 0 : TOOLBAR_BOTTOM;
  const right = peeking ? width + LEAVE_MARGIN : EDGE;
  return x >= -OVERSHOOT && x <= right && y >= top && y < frame.height;
}
