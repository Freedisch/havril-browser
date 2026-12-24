import type { ContentBounds } from './api';
import type { SpaceTheme } from './space-theme';
import type { PermissionRequest } from './types';

export type PreviewAction = 'close' | 'keep' | 'back';

export interface PreviewData {
  loading: boolean;
  canGoBack: boolean;
  /** The preview covers the sidebar, so it asks the page's permission questions itself. */
  permissionRequest?: PermissionRequest;
  theme: SpaceTheme;
}

export const PREVIEW_RADIUS = 12;

/** Where the page floats. The native view fills this; the controls sit in the margin that is left around it. */
export function previewBounds(width: number, height: number): ContentBounds {
  const x = Math.max(Math.round(width * .065), Math.floor((width - 1200) / 2));
  const y = Math.max(40, Math.round(height * .055));
  return { x, y, width: width - 2 * x, height: height - 2 * y };
}
