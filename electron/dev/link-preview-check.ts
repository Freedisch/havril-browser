import assert from 'node:assert/strict';
import { once } from 'node:events';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { app, type WebContents } from 'electron';
import type { Services } from '../app/services';

async function until(what: string, ready: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await ready()) return;
    await wait(50);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

/** Native input exercises the isolated page preload, Chromium's decision to open a tab and the trusted controls. */
export async function runLinkPreviewCheck({ tabs, db, shell, permissions, credentialPrompts }: Services, capturePath: (suffix: string) => string) {
  const server = createServer((request, response) => {
    if (request.url === '/file') {
      response.setHeader('content-type', 'application/zip');
      response.setHeader('content-disposition', 'attachment; filename="havril-preview-check.zip"');
      response.end('zip');
      return;
    }
    response.setHeader('content-type', 'text/html');
    response.end(`<!doctype html><style>body { padding: 30px; font: 16px system-ui } a,input { display: block; padding: 20px }</style>
      <title>Reading list</title><h1>Reading list</h1>
      <a target="_blank" rel="noopener noreferrer" href="/article"><b>Read article</b></a>
      <a id="local" href="/local">Stay in this tab</a><input placeholder="Notes">`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const source = tabs.create();
  const parent = tabs.view(source.id)!.webContents;
  const controls = shell.palette.webContents;
  const count = db.listTabs().length;
  const downloadsPath = app.getPath('downloads');
  async function click(page: WebContents, selector: string) {
    const point = await page.executeJavaScript(`(() => {
      const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
      return { x: Math.round(r.x + 12), y: Math.round(r.y + r.height / 2) };
    })()`);
    page.sendInputEvent({ type: 'mouseMove', ...point });
    await wait(100);
    for (const type of ['mouseDown', 'mouseUp'] as const) page.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
  }
  const text = () => controls.executeJavaScript('document.body.innerText') as Promise<string>;
  const open = async () => {
    await click(parent, 'a b');
    await until('the article preview', () => {
      const page = tabs.preview.current?.view.webContents;
      return page?.getURL() === origin + '/article' && !page.isLoadingMainFrame();
    });
    const page = tabs.preview.current!.view.webContents;
    assert.equal(page.session, parent.session);
    assert.equal(tabs.activeTabId, source.id);
    assert.equal(db.listTabs().length, count);
    assert.equal(await page.executeJavaScript('!window.opener && !window.require && !window.northstar'), true);
    return page;
  };
  try {
    await parent.loadURL(origin);
    await parent.executeJavaScript("document.querySelector('input').value = 'Keep my place'");
    await wait(500);
    const first = await open();
    await until('preview controls', () => controls.executeJavaScript('!!document.querySelector(".preview-keep")'));
    await writeFile(capturePath('link-preview'), (await controls.capturePage()).toPNG());
    first.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
    await until('Escape to restore the opener', () => first.isDestroyed() && parent.isFocused());
    assert.equal(await parent.executeJavaScript("document.querySelector('input').value"), 'Keep my place');
    assert.equal(db.listTabs().length, count);

    const second = await open();
    await click(controls, '.preview-backdrop');
    await until('a click outside to dismiss the preview', () => second.isDestroyed() && parent.isFocused());

    const article = await open();
    await article.executeJavaScript("document.querySelector('a').href = '/next'");
    await click(article, 'a b');
    await until('another link in the same preview', () => article.getURL() === origin + '/next' && !article.isLoadingMainFrame());
    assert.equal(db.listTabs().length, count);
    await click(controls, 'button[title="Back"]');
    await until('preview history', () => article.getURL() === origin + '/article' && !article.isLoadingMainFrame());
    await article.executeJavaScript("document.querySelector('input').value = 'Unsent notes'");
    await click(controls, '.preview-keep');
    await until('the same live page to become a tab', () => !tabs.preview.current && tabs.activeView?.webContents === article);
    assert.equal(db.listTabs().length, count + 1);
    assert.equal(await article.executeJavaScript("document.querySelector('input').value"), 'Unsent notes');
    tabs.close(tabs.activeTabId!);

    // The sidebar is out of reach, so the preview asks for the page. Its answer must still count.
    const asking = await open();
    const ask = () => void asking.executeJavaScript('Notification.requestPermission().then(answer => { window.answer = answer; }); 0', true);
    const answer = () => asking.executeJavaScript('window.answer') as Promise<string | undefined>;
    ask();
    await until('the permission question in the preview', async () => (await text()).includes('Allow notifications?'));
    assert.equal(await shell.window.webContents.executeJavaScript('!!document.querySelector(".permission-card")'), false);
    await writeFile(capturePath('link-preview-question'), (await controls.capturePage()).toPNG());
    await click(controls, '.preview-question .allow');
    await until('the page to be allowed', async () => await answer() === 'granted' && asking.isFocused());
    await until('the question to go away', async () => !permissions.current && !(await text()).includes('Allow notifications?'));
    // Passwords and passkeys are answered in the sidebar, so the page moves out of the preview.
    const saving = credentialPrompts.ask({ kind: 'save-password', origin, username: 'reader', update: false }, asking);
    assert.equal(tabs.preview.current, undefined);
    assert.equal(tabs.activeView?.webContents, asking);
    credentialPrompts.cancel();
    await saving;
    tabs.close(tabs.activeTabId!);

    await parent.executeJavaScript("document.querySelector('a').href = '/file'");
    const downloads = db.listDownloads().length;
    // The throwaway profile, not the real Downloads folder.
    app.setPath('downloads', app.getPath('userData'));
    await click(parent, 'a b');
    await until('the download', () => db.listDownloads().length === downloads + 1);
    await until('the empty preview to close', () => !tabs.preview.current && parent.isFocused());
    await until('the download to finish', () => db.listDownloads()[0].state === 'completed');
    assert.equal(db.listTabs().length, count);

    await click(parent, '#local');
    await until('normal same-tab navigation', () => parent.getURL() === origin + '/local');
    assert.equal(tabs.preview.current, undefined);
    assert.equal(db.listTabs().length, count);
    console.log('Link preview checks passed');
  } finally {
    app.setPath('downloads', downloadsPath);
    tabs.close(source.id);
    server.close();
  }
}
