import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import { BaseWindow } from 'electron';
import type { Services } from '../app/services';

async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await wait(50);
  assert.ok(check(), 'Timed out waiting for the meeting mini-player');
}

/** Use the real tab and native window, with a local Meet fixture and a canvas stream in place of a camera. */
export async function runMeetingCheck({ tabs, shell, miniPlayer }: Services) {
  const previous = tabs.activeTabId!;
  const enabled = miniPlayer.enabled;
  const tab = tabs.create();
  const view = tabs.view(tab.id)!;
  const page = view.webContents;
  const { protocol } = page.session;
  const floating = () => BaseWindow.getAllWindows().find(win => win !== shell.window && win.contentView.children.includes(view));
  const leaveTab = async () => {
    tabs.show(previous);
    await until(() => miniPlayer.tabId === tab.id);
    const window = floating();
    assert.ok(window);
    assert.ok(window.isVisible() && window.isAlwaysOnTop());
    assert.equal(tabs.focusedTabId, previous);
    assert.ok(!shell.window.contentView.children.includes(view));
    return window;
  };
  miniPlayer.enabled = true;
  protocol.handle('https', () => new Response(`<!doctype html><title>Call</title>
    <video muted autoplay></video><canvas></canvas><script>
      window.stream = document.querySelector('canvas').captureStream(5);
      addEventListener('load', () => {
        document.querySelector('video').srcObject = stream;
        document.querySelector('canvas').getContext('2d').fillRect(0, 0, 50, 50);
      });
      window.join = () => document.body.insertAdjacentHTML('beforeend',
        '<button style="position:fixed;right:0;bottom:0;width:80px;height:60px" aria-label="Quitter"><i>call_end</i></button>');
    </script>`, { headers: { 'Content-Type': 'text/html' } }));
  try {
    await page.loadURL('https://meet.google.com/abc-defg-hij');
    tabs.show(previous);
    assert.equal(await miniPlayer.request(tab.id), false, 'A lobby preview must stay in the tab');
    tabs.show(tab.id);
    await page.executeJavaScript('join()');
    assert.equal(await miniPlayer.requestFromVisibleTabs(), false);
    tabs.show(previous);
    tabs.show(tab.id);
    await page.executeJavaScript('true');
    assert.equal(floating(), undefined, 'Returning immediately must cancel the pending request');

    const first = await leaveTab();
    assert.ok(await page.executeJavaScript('innerWidth >= 719 && innerHeight >= 419'));
    first.setContentSize(510, 360);
    await until(() => view.getBounds().width === 510 && view.getBounds().height === 360);
    await page.executeJavaScript(`window.clicked = new Promise(resolve => {
      document.querySelector('button').onclick = () => resolve(true);
      setTimeout(() => resolve(false), 2000);
    }); void 0`);
    page.sendInputEvent({ type: 'mouseMove', x: 490, y: 340 });
    await wait(100);
    for (const type of ['mouseDown', 'mouseUp'] as const) {
      page.sendInputEvent({ type, x: 490, y: 340, button: 'left', clickCount: 1 });
    }
    assert.ok(await page.executeJavaScript('window.clicked'), 'Scaled call controls must accept clicks');
    tabs.show(tab.id);
    assert.ok(first.isDestroyed() && shell.window.contentView.children.includes(view));
    assert.deepEqual(view.getBounds(), tabs.contentBounds);
    assert.equal(await page.executeJavaScript('innerWidth'), tabs.contentBounds.width);
    assert.equal(await page.executeJavaScript('stream.active'), true);

    const second = await leaveTab();
    second.close();
    await until(() => second.isDestroyed());
    assert.equal(miniPlayer.tabId, undefined);
    assert.equal(await page.executeJavaScript('stream.active'), true, 'Closing the miniature must keep the call alive');
    tabs.show(tab.id);
    await leaveTab();
    tabs.openSplit(tab.id);
    assert.equal(floating(), undefined);
    assert.ok(shell.window.contentView.children.includes(view));
    tabs.closeSplit();
    await until(() => miniPlayer.tabId === tab.id);
    miniPlayer.toggle();
    assert.equal(floating(), undefined);
    assert.equal(await miniPlayer.request(tab.id), false);
    miniPlayer.toggle();

    tabs.show(tab.id);
    await page.executeJavaScript('document.querySelector("video").remove()');
    await leaveTab();
    await page.executeJavaScript('document.querySelector("button").remove()');
    await until(() => !floating());
    assert.equal(miniPlayer.tabId, undefined, 'Ending an audio-only call must dismiss the miniature');
    tabs.show(tab.id);
    await page.executeJavaScript('join()');
    await leaveTab();
    await page.loadURL('https://meet.google.com.example.org/');
    assert.equal(floating(), undefined);
    await page.executeJavaScript('join()');
    assert.equal(await miniPlayer.request(tab.id), false);
    tabs.show(tab.id);
    await page.loadURL('https://meet.google.com/abc-defg-hij');
    await page.executeJavaScript(`document.body.insertAdjacentHTML('beforeend', '<button aria-label="Leave call"></button>')`);
    const last = await leaveTab();
    tabs.close(tab.id);
    assert.ok(last.isDestroyed());
    console.log('Meeting mini-player checks passed');
  } finally {
    protocol.unhandle('https');
    if (miniPlayer.enabled !== enabled) miniPlayer.toggle();
    if (tabs.view(tab.id)) tabs.close(tab.id);
    tabs.show(previous);
  }
}
