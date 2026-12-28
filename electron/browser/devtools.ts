import type { WebContents } from 'electron';

export type DevToolsAction = 'toggle' | 'console' | 'inspect';

export function devToolsShortcut(input: Electron.Input, platform = process.platform): DevToolsAction | undefined {
  if (input.type !== 'keyDown') return;
  const { meta, control, alt, shift, code } = input;
  if (input.key === 'F12' && !meta && !control && !alt && !shift) return 'toggle';
  // Option can turn the character into a dead key on macOS. Match the physical key as well.
  const key = input.key.toLowerCase();
  if (platform === 'darwin') {
    if (!meta || control) return;
    if (shift && !alt && (key === 'c' || code === 'KeyC')) return 'inspect';
    if (!alt || shift) return;
  } else if (!control || !shift || meta || alt) return;
  if (key === 'i' || code === 'KeyI') return 'toggle';
  if (key === 'j' || code === 'KeyJ') return 'console';
  if (key === 'c' || code === 'KeyC') return 'inspect';
}

// Electron has no panel selector. Run only these fixed commands in Chromium's own DevTools frontend.
const commands = {
  console: "DevToolsAPI.showPanel('console')",
  inspect: "DevToolsAPI.showPanel('elements'); DevToolsAPI.enterInspectElementMode()",
  // When the dock has focus, keys go straight to DevTools, bypassing the page's before-input-event.
  shortcuts: `window.addEventListener('keydown', event => {
    if (event.altKey || event.metaKey) return;
    const plainF12 = event.key === 'F12' && !event.ctrlKey && !event.shiftKey;
    const ctrlShift = ${process.platform !== 'darwin'} && event.ctrlKey && event.shiftKey;
    if (plainF12 || (ctrlShift && event.code === 'KeyI')) {
      event.preventDefault();
      if (!event.repeat) InspectorFrontendHost.closeWindow();
    } else if (ctrlShift && event.code === 'KeyJ') {
      event.preventDefault();
      DevToolsAPI.showPanel('console');
    }
  }, true)`
};

function inDevTools(page: WebContents, command: keyof typeof commands) {
  const tools = page.devToolsWebContents;
  if (!tools || tools.isDestroyed() || !tools.getURL().startsWith('devtools://devtools/')) return;
  if (command !== 'shortcuts') tools.focus();
  void tools.executeJavaScript(commands[command]).catch(error => {
    if (!tools.isDestroyed()) console.error('DevTools command failed', error);
  });
}

export function attachDevTools(page: WebContents) {
  page.on('devtools-opened', () => inDevTools(page, 'shortcuts'));
  page.on('devtools-reload-page', () => page.reload());
}

/** Use Chromium's own dock, which remembers the user's last dock position. */
export function runDevTools(page: WebContents, action: DevToolsAction) {
  if (page.isDestroyed()) return;
  if (action === 'toggle') return page.toggleDevTools();
  const showPanel = () => inDevTools(page, action);
  // isDevToolsOpened() can be true before the frontend is ready to receive commands.
  if (page.devToolsWebContents) showPanel();
  else {
    page.once('devtools-opened', showPanel);
    if (!page.isDevToolsOpened()) page.openDevTools();
  }
}
