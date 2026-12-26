// A sandboxed frame preload, registered only in browsing sessions. Never expose an IPC bridge to the site.
import { contextBridge, ipcRenderer, webFrame } from 'electron';

/** Runs in the page world before YouTube's inline player bootstrap. No imports or privileged arguments. */
function filterYouTubePlayer() {
  type Data = Record<string, unknown>;
  function strip(player: Data) {
    // Keep streams, captions, video details and playback state intact, including on live videos.
    for (const key of ['playerAds', 'adPlacements', 'adSlots', 'adBreakHeartbeatParams']) {
      Reflect.deleteProperty(player, key);
    }
  }

  function clean(value: unknown) {
    if (!value || typeof value !== 'object') return;
    const data = value as Data;
    if (data.playerResponse && typeof data.playerResponse === 'object') strip(data.playerResponse as Data);
    if (data.playabilityStatus || data.videoDetails || data.streamingData) strip(data);
    // Shorts interleaves sponsored entries with the next videos in the feed.
    if (Array.isArray(data.entries)) {
      const videos = data.entries.filter(entry => !entry?.command?.reelWatchEndpoint?.adClientParams?.isAd);
      if (videos.length !== data.entries.length) data.entries = videos;
    }
  }

  // The initial response is frequently a literal assignment, bypassing both fetch and JSON.parse.
  let initial: unknown;
  Object.defineProperty(window, 'ytInitialPlayerResponse', {
    configurable: true, enumerable: true, get: () => initial,
    set(value) {
      if (value && typeof value === 'object') strip(value);
      initial = value;
    }
  });

  // Subsequent player requests (including in-page navigation and mid-roll schedules) arrive as JSON.
  function playerResponse(value: unknown) {
    if (Array.isArray(value)) {
      for (const entry of value) clean(entry);
    } else clean(value);
    return value;
  }
  JSON.parse = new Proxy(JSON.parse, {
    apply(parse, receiver, args) {
      const value = Reflect.apply(parse, receiver, args);
      if (typeof args[0] === 'string' && /"(?:adPlacements|adSlots|playerAds|adBreakHeartbeatParams|adClientParams)"/.test(args[0])) {
        playerResponse(value);
      }
      return value;
    }
  });
  const json = Response.prototype.json;
  Response.prototype.json = function () { return json.call(this).then(playerResponse); };

  // XHR with responseType=json uses Chromium's parser directly, bypassing both hooks above.
  const xhr = Object.getOwnPropertyDescriptor(XMLHttpRequest.prototype, 'response');
  if (xhr?.configurable && xhr.get) {
    const read = xhr.get;
    Object.defineProperty(XMLHttpRequest.prototype, 'response', {
      ...xhr,
      get(this: XMLHttpRequest) {
        const value = read.call(this);
        return this.responseType === 'json' ? playerResponse(value) : value;
      }
    });
  }
}

async function hideAds() {
  const styles: string | undefined = await ipcRenderer.invoke('adblock:styles');
  if (styles === undefined) return;
  if (styles) webFrame.insertCSS(styles, { cssOrigin: 'user' });
  // Ghostery indexes generic class and ID rules separately. Send only a bounded set of tokens, never page text.
  if (document.readyState === 'loading') await new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
  const classes = new Set<string>();
  const ids = new Set<string>();
  const elements = document.getElementsByTagName('*');
  for (let i = 0; i < Math.min(elements.length, 5000) && classes.size + ids.size < 1500; i++) {
    const element = elements[i];
    if (element.id && element.id.length <= 100) ids.add(element.id);
    for (const name of element.classList) {
      if (name.length <= 100) classes.add(name);
      if (classes.size >= 1500) break;
    }
  }
  const extra = await ipcRenderer.invoke('adblock:styles', { classes: [...classes], ids: [...ids] });
  if (extra) webFrame.insertCSS(extra, { cssOrigin: 'user' });
}

if (location.protocol === 'https:' || location.protocol === 'http:') {
  // Only YouTube needs a synchronous decision. Waiting for a Promise here lets the first ad start.
  if (/(^|\.)youtube(?:-nocookie)?\.com\.?$/i.test(location.hostname) && ipcRenderer.sendSync('adblock:enabled')) {
    contextBridge.executeInMainWorld({ func: filterYouTubePlayer });
    webFrame.insertCSS('ytd-ad-slot-renderer, ytd-promoted-sparkles-web-renderer, ytd-display-ad-renderer, #masthead-ad, #player-ads, .ytp-ad-overlay-container { display: none !important }', { cssOrigin: 'user' });
  }
  void hideAds().catch(() => { /* The frame may have navigated or closed. */ });
}
