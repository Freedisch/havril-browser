import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Session, WebContents } from 'electron';
import { acceptLanguages, chromiumUserAgent, configureBrowserSession, readClientHints } from './user-agent';

test('the reduced user agent follows Chromium upgrades and preserves the platform', () => {
  for (const platform of ['Macintosh; Intel Mac OS X 10_15_7', 'X11; Linux x86_64', 'Windows NT 10.0; Win64; x64']) {
    const prefix = `Mozilla/5.0 (${platform}) AppleWebKit/537.36 (KHTML, like Gecko)`;
    const original = `${prefix} Havril/1.2.3-beta Chrome/162.0.8300.42 Electron/47.0.0 Safari/537.36`;
    const reduced = `${prefix} Chrome/162.0.0.0 Safari/537.36`;
    assert.equal(chromiumUserAgent(original), reduced);
    assert.equal(chromiumUserAgent(reduced), reduced);
  }
});

test('the browser locale gets a language fallback only when needed', () => {
  assert.equal(acceptLanguages('en-GB'), 'en-GB,en');
  assert.equal(acceptLanguages('zh-Hant-TW'), 'zh-Hant-TW,zh');
  assert.equal(acceptLanguages('de'), 'de');
});

test('only fill missing navigation hints with values reported by the local engine', async () => {
  const shell = { executeJavaScriptInIsolatedWorld: async () => ({
    brands: [{ brand: 'Chromium', version: '162' }, { brand: 'Not A;Brand', version: '99' }],
    mobile: false, platform: 'Linux'
  }) } as unknown as WebContents;
  const hints = await readClientHints(shell);
  assert.deepEqual(hints, {
    'Sec-CH-UA': '"Chromium";v="162", "Not A;Brand";v="99"', 'Sec-CH-UA-Mobile': '?0', 'Sec-CH-UA-Platform': '"Linux"'
  });

  let send!: (details: { requestHeaders: Record<string, string> }, done: (reply: Electron.BeforeSendResponse) => void) => void;
  const session = {
    getUserAgent: () => 'original',
    setUserAgent: (ua: string, languages: string) => assert.deepEqual([ua, languages], ['original', 'fr-CA,fr']),
    webRequest: { onBeforeSendHeaders(filter: Electron.WebRequestFilter, listener: typeof send) {
      assert.deepEqual(filter.types, ['mainFrame']);
      assert.ok(filter.urls.includes('https://*/*'));
      assert.ok(!filter.urls.includes('http://*/*'));
      send = listener;
    } }
  } as unknown as Session;
  configureBrowserSession(session, 'fr-CA', undefined);
  assert.equal(send, undefined);
  configureBrowserSession(session, 'fr-CA', hints);
  const issue = (requestHeaders: Record<string, string>) => {
    const replies: Electron.BeforeSendResponse[] = [];
    send({ requestHeaders }, reply => replies.push(reply));
    assert.equal(replies.length, 1);
    return replies[0];
  };
  const request = { 'user-agent': 'original', Accept: 'text/html' };
  assert.deepEqual(issue(request), { requestHeaders: { ...request, ...hints } });
  assert.deepEqual(issue({ ...request, 'sEC-ch-UA': '"Different";v="12"' }), {});
  assert.deepEqual(issue({ ...request, 'Sec-CH-UA-Mobile': '?1' }), {});
  assert.deepEqual(issue({ 'User-Agent': 'DevTools override' }), {});
  assert.deepEqual(issue({}), {});
});
