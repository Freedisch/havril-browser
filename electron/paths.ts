import { app } from 'electron';
import { join } from 'node:path';

// This file compiles to dist-electron/electron/paths.js, beside dist-renderer/. Every path into the build starts here.
const build = __dirname;

/** For Havril's own renderers: the shell, the new-tab palette and the peeking sidebar. */
export const SHELL_PRELOAD = join(build, 'preload/preload.js');
/** For web pages. */
export const PAGE_PRELOAD = join(build, 'preload/page-preload.js');
export const RENDERER_INDEX = join(build, '../../dist-renderer/index.html');

export const dockIcon = () => join(app.getAppPath(), 'assets/dock.png');
