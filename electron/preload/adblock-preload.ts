// A sandboxed frame preload, registered only in browsing sessions. Never expose an IPC bridge to the site.
import { ipcRenderer, webFrame } from 'electron';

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
  void hideAds().catch(() => { /* The frame may have navigated or closed. */ });
}
