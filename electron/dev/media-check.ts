import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { app } from 'electron';
import type { PermissionAnswer } from '../../shared/types';
import type { Services } from '../app/services';

/** Drive the real sidebar and Chromium's simulated microphone and camera. Never open physical devices in tests. */
export async function runMediaCheck({ tabs, shell, permissions }: Services) {
  assert.ok(app.commandLine.hasSwitch('use-fake-device-for-media-stream'));
  const server = createServer((request, response) => {
    if (request.url === '/restricted') response.setHeader('Permissions-Policy', 'camera=()');
    response.setHeader('content-type', 'text/html');
    // Meeting sites choose between browser-rendered capture controls and a getUserMedia button at page load.
    response.end(`<!doctype html><title>Call</title>
      <usermedia id="call"><button>Use microphone and camera</button></usermedia>
      <script>
        const control = document.getElementById('call');
        if ('HTMLUserMediaElement' in window) {
          control.setConstraints({ audio: { echoCancellation: true }, video: { width: 640 } });
        } else {
          control.querySelector('button').onclick = () => {
            window.callResult = navigator.mediaDevices.getUserMedia({ audio: true, video: true }).then(stream => {
              const tracks = stream.getTracks();
              const live = tracks.filter(t => t.readyState === 'live').map(t => t.kind).sort();
              tracks.forEach(t => t.stop());
              return live;
            }, error => error.name);
          };
        }
      </script>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const tab = tabs.create();
  const page = tabs.view(tab.id)!.webContents;
  const sidebar = shell.window.webContents;
  const states = () => page.executeJavaScript(`Promise.all(['microphone', 'camera'].map(async name =>
    (await navigator.permissions.query({ name })).state))`);
  const request = (audio: boolean, video: boolean) => page.executeJavaScript(`
    navigator.mediaDevices.getUserMedia({ audio: ${audio}, video: ${video} }).then(stream => {
      const tracks = stream.getTracks();
      const live = tracks.filter(t => t.readyState === 'live').map(t => t.kind).sort();
      tracks.forEach(t => t.stop());
      return live;
    }, error => error.name)
  `, true);
  const answer = async (question: string, choice: PermissionAnswer) => {
    const selector = choice === 'always' ? '.always-allow' : choice ? '.allow' : 'button';
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await sidebar.executeJavaScript(`document.querySelector('.permission-card .permission-title')?.innerText`) === question) {
        sidebar.focus();
        await sidebar.executeJavaScript(`document.querySelector('.permission-card ${selector}').click()`);
        return;
      }
      await wait(50);
    }
    assert.fail(`Missing permission question: ${question}`);
  };
  try {
    await page.loadURL(origin);
    page.focus();
    assert.deepEqual(await states(), ['prompt', 'prompt']);
    await page.executeJavaScript(`(async () => {
      window.microphone = await navigator.permissions.query({ name: 'microphone' });
      microphone.onchange = () => { window.changedTo = microphone.state; };
    })()`);
    const audio = request(true, false);
    await answer('Use your microphone?', true);
    assert.deepEqual(await audio, ['audio']);
    assert.equal(await page.executeJavaScript('window.changedTo'), 'granted');
    assert.deepEqual(await states(), ['granted', 'prompt']);
    const camera = request(false, true);
    await answer('Use your camera?', false);
    assert.equal(await camera, 'NotAllowedError');
    assert.deepEqual(await states(), ['granted', 'denied']);
    await page.loadURL(origin + '/meeting');
    assert.deepEqual(await states(), ['prompt', 'prompt']);
    assert.equal(await page.executeJavaScript(`['HTMLUserMediaElement', 'HTMLCameraElement', 'HTMLMicrophoneElement']
      .some(name => name in window)`), false);
    const point = await page.executeJavaScript(`(() => {
      const rect = document.querySelector('#call button').getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
    })()`);
    page.sendInputEvent({ type: 'mouseMove', ...point });
    await wait(100);
    for (const type of ['mouseDown', 'mouseUp'] as const) {
      page.sendInputEvent({ type, ...point, button: 'left', clickCount: 1 });
    }
    await answer('Use your camera and microphone?', 'always');
    assert.deepEqual(await page.executeJavaScript('window.callResult'), ['audio', 'video']);
    assert.deepEqual(await states(), ['granted', 'granted']);
    assert.equal(await page.executeJavaScript(`navigator.mediaDevices.enumerateDevices().then(devices =>
      ['audioinput','videoinput'].every(kind => devices.some(d => d.kind === kind && d.label)))`), true);
    assert.deepEqual(await Promise.all([request(true, false), request(false, true)]), [['audio'], ['video']]);
    assert.equal(permissions.current, undefined);
    await page.loadURL(origin + '/next-meeting');
    assert.deepEqual(await states(), ['granted', 'granted']);
    assert.deepEqual(await request(true, true), ['audio', 'video']);
    assert.equal(permissions.current, undefined);
    await page.loadURL(origin + '/restricted');
    assert.deepEqual(await states(), ['granted', 'denied']);
    await page.loadURL(origin + '/settings');
    await page.executeJavaScript(`(async () => { window.micStatus = await navigator.permissions.query({ name: 'microphone' }); })()`);
    await sidebar.executeJavaScript('window.northstar.openSettings()');
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await sidebar.executeJavaScript('document.querySelectorAll("#settings-media + div button").length === 2')) break;
      await wait(50);
    }
    await sidebar.executeJavaScript(`document.querySelector('button[aria-label^="Remove microphone access"]').click()`);
    for (let attempt = 0; attempt < 100 && await page.executeJavaScript('micStatus.state !== "prompt"'); attempt++) await wait(50);
    assert.equal(await page.executeJavaScript('micStatus.state'), 'prompt');
    assert.deepEqual(await states(), ['prompt', 'granted']);
    await sidebar.executeJavaScript(`document.querySelector('button[aria-label^="Remove camera access"]').click()`);
    for (let attempt = 0; attempt < 100 && (await states())[1] !== 'prompt'; attempt++) await wait(50);
    await sidebar.executeJavaScript(`document.querySelector('[aria-label="Close settings"]').click()`);
    await wait(100);
    assert.deepEqual(await states(), ['prompt', 'prompt']);
    const denied = request(true, true);
    await answer('Use your camera and microphone?', false);
    assert.equal(await denied, 'NotAllowedError');
    await page.loadURL(origin + '/restricted');
    assert.deepEqual(await states(), ['prompt', 'denied']);
    console.log('Camera and microphone checks passed');
  } finally {
    tabs.close(tab.id);
    server.close();
  }
}
