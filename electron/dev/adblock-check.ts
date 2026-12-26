import assert from 'node:assert/strict';
import { once } from 'node:events';
import type { Services } from '../app/services';

// Serve a fixture inside the capture profile, so CI can exercise the real document-start timing without contacting YouTube.
const fixture = `<!doctype html><meta charset="utf-8"><title>Player check</title>
<script>
  var ytInitialPlayerResponse = {
    videoDetails: { videoId: 'original' }, streamingData: { formats: [1] },
    adPlacements: [{ start: 0 }], playerAds: [{}], adSlots: [{ start: 60 }], adBreakHeartbeatParams: 'ad'
  };
  window.sawAd = 'adSlots' in ytInitialPlayerResponse || 'playerAds' in ytInitialPlayerResponse ||
    'adPlacements' in ytInitialPlayerResponse || 'adBreakHeartbeatParams' in ytInitialPlayerResponse;
  window.later = JSON.parse('[{"playerResponse":{"adSlots":[1],"videoDetails":{"videoId":"next"}}}]')[0].playerResponse;
</script>
<ytd-ad-slot-renderer>Promotion</ytd-ad-slot-renderer>
<div id="movie_player">Video</div>
<script src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js"></script>`;

export async function runAdBlockChecks({ tabs, shell, adBlocker }: Services) {
  const page = tabs.focusedView()!.webContents;
  const { protocol } = page.session;
  const url = 'https://www.youtube.com/watch?v=fixture';
  const inspect = () => page.executeJavaScript(`(async () => {
    const next = await new Response('{"playabilityStatus":{"status":"OK"},"adPlacements":[1]}').json();
    const shorts = JSON.parse('{"entries":[{"videoId":"keep"},{"command":{"reelWatchEndpoint":{"adClientParams":{"isAd":true}}}}]}');
    const player = await new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', '/youtubei/v1/player');
      xhr.responseType = 'json';
      xhr.onload = () => resolve(xhr.response);
      xhr.onerror = reject;
      xhr.send();
    });
    return {
      initialAd: window.sawAd, nextAd: 'adSlots' in window.later, fetchedAd: 'adPlacements' in next,
      xhrAd: 'playerAds' in player, shorts: shorts.entries.length,
      scriptLoaded: Boolean(window.loadedAd),
      bannerHidden: getComputedStyle(document.querySelector('ytd-ad-slot-renderer')).display === 'none',
      content: ytInitialPlayerResponse.streamingData.formats[0] === 1 && later.videoDetails.videoId === 'next'
        && next.playabilityStatus.status === 'OK' && document.querySelector('#movie_player').checkVisibility()
        && player.videoDetails.videoId === 'xhr' && shorts.entries[0].videoId === 'keep',
      isolated: !window.northstar && !window.require
    };
  })()`);
  const toggle = async () => {
    const loaded = once(page, 'did-finish-load', { signal: AbortSignal.timeout(5000) });
    await shell.window.webContents.executeJavaScript(`document.querySelector('.ad-shield').click()`);
    await loaded;
  };
  protocol.handle('https', request => {
    if (request.url === 'https://www.youtube.com.example.org/watch') {
      return new Response('<!doctype html><div class="ad-slot">Ad</div><main>Article</main>', { headers: { 'Content-Type': 'text/html' } });
    }
    if (request.url === url || request.url === 'https://www.youtube-nocookie.com/embed/fixture') {
      return new Response(fixture, { headers: { 'Content-Type': 'text/html' } });
    }
    if (request.url.endsWith('/youtubei/v1/player')) return Response.json({ videoDetails: { videoId: 'xhr' }, playerAds: [{}] });
    if (request.url.endsWith('/adsbygoogle.js')) return new Response('window.loadedAd = true', { headers: { 'Content-Type': 'text/javascript' } });
    return new Response(null, { status: 404 });
  });
  try {
    await page.loadURL(url);
    const protectedPage = {
      initialAd: false, nextAd: false, fetchedAd: false, xhrAd: false, shorts: 1,
      scriptLoaded: false, bannerHidden: true, content: true, isolated: true
    };
    assert.deepEqual(await inspect(), protectedPage);
    assert.ok(adBlocker.status(page).blocked > 0);
    await toggle();
    assert.deepEqual(await inspect(), {
      initialAd: true, nextAd: true, fetchedAd: true, xhrAd: true, shorts: 2,
      scriptLoaded: true, bannerHidden: false, content: true, isolated: true
    });
    assert.equal(adBlocker.status(page).blocked, 0);
    await toggle();
    assert.deepEqual(await inspect(), protectedPage);
    await page.loadURL('https://www.youtube-nocookie.com/embed/fixture');
    assert.deepEqual(await inspect(), protectedPage);
    await page.loadURL('https://www.youtube.com.example.org/watch');
    assert.equal(await page.executeJavaScript(`'ytInitialPlayerResponse' in window`), false);
    assert.ok(await page.executeJavaScript(`(async () => {
      const ad = document.querySelector('.ad-slot');
      for (let i = 0; i < 50 && ad.checkVisibility(); i++) await new Promise(resolve => setTimeout(resolve, 20));
      return getComputedStyle(ad).display === 'none' && document.querySelector('main').checkVisibility();
    })()`));
    console.log('Ad blocking checks passed');
  } finally {
    protocol.unhandle('https');
  }
}
