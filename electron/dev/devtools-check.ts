import type { WebContents } from 'electron';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Services } from '../app/services';
import { NEW_TAB_URL } from '../browser/new-tab-page';

async function waitFor(name: string, ready: () => boolean | Promise<boolean>) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (await ready()) return;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${name}`);
}

/** Drive the real DevTools frontend so changes to Chromium's panel commands are caught on upgrade. */
export async function runDevToolsCheck({ db, shell, tabs }: Services) {
  const left = tabs.activeView!;
  const { id } = db.createTab(tabs.activeSpaceId, NEW_TAB_URL);
  tabs.openSplit(id);
  const right = tabs.view(id)!.webContents;
  const key = (target: WebContents, keyCode: string) => {
    const modifiers: Electron.KeyboardInputEvent['modifiers'] = keyCode === 'F12' ? []
      : process.platform === 'darwin' ? ['meta', 'alt'] : ['control', 'shift'];
    target.sendInputEvent({ type: 'keyDown', keyCode, modifiers });
    target.sendInputEvent({ type: 'keyUp', keyCode, modifiers });
  };
  try {
    await right.loadURL('data:text/html,<title>Inspect</title><p>Pick me</p>');
    await waitFor('the split page to be visible', () => !tabs.overlayOpen);
    shell.window.webContents.focus();
    key(shell.window.webContents, 'J');
    await waitFor('DevTools on the focused split page', () => Boolean(right.devToolsWebContents));
    if ([left, shell.window, shell.palette, shell.sidebar].some(view => view.webContents.isDevToolsOpened())) {
      throw new Error('DevTools opened on the wrong target');
    }
    const tools = right.devToolsWebContents!;
    // DevTools renders its tab strip and element picker inside nested shadow roots.
    const has = (selector: string) => tools.executeJavaScript(`(() => {
      function matches(root) {
        return !!root.querySelector(${JSON.stringify(selector)}) ||
          [...root.querySelectorAll('*')].some(node => node.shadowRoot && matches(node.shadowRoot));
      }
      return matches(document);
    })()`);
    await waitFor('the Console panel', () => has('#tab-console.selected'));
    right.focus();
    key(right, 'C');
    await waitFor('the Elements panel and picker', async () => await has('#tab-elements.selected') && await has('button.toggled'));
    key(tools, 'F12');
    await waitFor('F12 to close the focused inspector', () => !right.isDevToolsOpened());
    console.log('DevTools checks passed');
  } finally {
    tabs.close(id);
  }
}
