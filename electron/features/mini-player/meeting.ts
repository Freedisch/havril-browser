import { BaseWindow, screen, type BrowserWindow, type WebContents, type WebContentsView } from 'electron';

export function isMeetPage(page: WebContents | undefined) {
  return page && !page.isDestroyed() && page.getURL().startsWith('https://meet.google.com/');
}

// A camera preview also plays video before joining. Look for in-call controls or a participant tile instead.
// The hang-up icon and tile attributes work across languages. Only a boolean leaves the isolated world.
const IN_CALL = `(() => {
  if (document.pictureInPictureElement || window.documentPictureInPicture?.window) return false;
  if (document.querySelector('[data-participant-id][data-requested-participant-id], [data-participant-id] video')) return true;
  if (document.querySelector('button[aria-label^="Leave call" i], [role="button"][aria-label^="Leave call" i]')) return true;
  return Array.from(document.querySelectorAll(':is(button, [role="button"]) :is(i, .google-symbols, .material-icons)'))
    .some(icon => icon.textContent.trim() === 'call_end');
})()`;

export async function inMeetCall(page: WebContents) {
  if (!isMeetPage(page)) return false;
  return await page.executeJavaScriptInIsolatedWorld(1001, [{ code: IN_CALL }]).catch(() => false) === true;
}

/** Lend the live tab to a small native window. Its WebContents, tracks and call controls stay together. */
export function floatMeeting(main: BrowserWindow, view: WebContentsView, dismissed: () => void) {
  const page = view.webContents;
  const area = screen.getDisplayMatching(main.getBounds()).workArea;
  const width = Math.min(460, area.width - 40);
  const height = Math.min(330, area.height - 40);
  const window = new BaseWindow({
    title: 'Google Meet', backgroundColor: '#202124', show: false, alwaysOnTop: true, skipTaskbar: true,
    minimizable: false, fullscreenable: false, minWidth: 340, minHeight: 240, width, height,
    x: area.x + area.width - width - 20, y: area.y + area.height - height - 20
  });
  // Keep the desktop call controls usable at small sizes without changing the saved zoom for Meet.
  const scalePage = !page.isDevToolsOpened();
  const fit = () => {
    const [width, height] = window.getContentSize();
    view.setBounds({ x: 0, y: 0, width, height });
    if (!scalePage) return;
    const scale = Math.min(1, width / 720, height / 420);
    page.enableDeviceEmulation({
      screenPosition: 'desktop', screenSize: { width: 0, height: 0 }, viewPosition: { x: 0, y: 0 },
      deviceScaleFactor: 0, scale, viewSize: { width: Math.round(width / scale), height: Math.round(height / scale) }
    });
  };

  let timer: NodeJS.Timeout | undefined;
  let detached = false;
  function detach() {
    if (detached) return;
    detached = true;
    clearTimeout(timer);
    page.off('render-process-gone', dismiss);
    page.off('did-start-navigation', navigating);
    window.off('resize', fit);
    if (scalePage && !page.isDestroyed() && !page.isCrashed()) page.disableDeviceEmulation();
    if (!window.isDestroyed()) window.contentView.removeChildView(view);
    dismissed();
  }
  function dismiss() {
    detach();
    if (!window.isDestroyed()) window.destroy();
  }
  function navigating({ isMainFrame, isSameDocument }: Electron.WebContentsDidStartNavigationEventParams) {
    if (isMainFrame && !isSameDocument) dismiss();
  }
  // Meet can end a call without navigating. Allow a brief gap while its controls are being rearranged.
  async function check(missed = false) {
    const active = await inMeetCall(page);
    if (detached) return;
    if (!active && missed) return dismiss();
    timer = setTimeout(() => void check(!active), 1000);
  }

  window.once('close', detach);
  window.once('closed', detach);
  window.on('resize', fit);
  page.on('render-process-gone', dismiss);
  page.on('did-start-navigation', navigating);
  if (process.platform === 'darwin') {
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  }
  window.contentView.addChildView(view);
  view.setBorderRadius(0);
  view.setVisible(true);
  fit();
  window.showInactive();
  timer = setTimeout(() => void check(), 1000);
  return dismiss;
}
