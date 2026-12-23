import { nativeTheme } from 'electron';
import { spaceColors } from '../../shared/space-look';
import { defaultTheme, type SpaceTheme } from '../../shared/space-theme';
import type { BrowserDatabase } from '../db/database';
import type { Shell } from './shell';

/** The active Space's theme decides light or dark and the window's own color. */
export class Appearance {
  constructor(
    private readonly db: BrowserDatabase,
    private readonly shell: Shell,
    private readonly activeSpaceId: () => string
  ) {}

  theme(): SpaceTheme {
    const space = this.db.listSpaces().find(candidate => candidate.id === this.activeSpaceId());
    return space?.theme ?? defaultTheme(space?.color ?? '#9b8afb');
  }

  apply() {
    const { appearance } = this.theme();
    if (nativeTheme.themeSource !== appearance) nativeTheme.themeSource = appearance;
    this.paint();
  }

  /** The window's own color shows for a moment while it grows, before the shell has drawn there. */
  readonly paint = () => {
    const { window } = this.shell;
    if (window && !window.isDestroyed()) window.setBackgroundColor(spaceColors(this.theme(), nativeTheme.shouldUseDarkColors ? 'dark' : 'light').frame);
  };
}
