// Page views are native, so CSS cannot round them. The shell and the main process share these numbers.
export const PAGE_RADIUS = 4;
export const SPLIT_GAP = 6;
export const SIDEBAR_WIDTH = 292;
/** Where the page area starts: the toolbar row and the padding above it. */
export const TOOLBAR_BOTTOM = 50;

/** The sidebar's width on screen, as styles.css lays it out. */
export function sidebarWidth(windowWidth: number, zoom: number) {
  return Math.round(Math.min(SIDEBAR_WIDTH * zoom, windowWidth - 520));
}
