import { resolveNavigationInput } from '../../shared/navigation';
import { LEGACY_NEW_TAB_URLS } from './legacy-new-tab';

// Tabs save this page's address. When you change the page, add the old address to legacy-new-tab.ts.
const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>New Tab</title>
  <style>
    * { box-sizing: border-box; }
    :root { color-scheme: light dark; --ink: light-dark(#111114, #f6f6f8); --paper: light-dark(#ffffff, #0e0e10); font-family: system-ui, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; color: var(--ink); }
    main { width: min(480px, calc(100vw - 32px)); padding-bottom: 4vh; }
    header { display: flex; align-items: center; gap: 14px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 34px; line-height: 1; font-weight: 750; letter-spacing: -.035em; }
    form { display: flex; height: 52px; border: 2px solid var(--ink); border-radius: 2px; background: var(--paper); }
    form:focus-within { box-shadow: 6px 6px 0 var(--ink); }
    input { flex: 1; min-width: 0; padding: 0 16px; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; font-size: 16px; }
    input::placeholder { color: light-dark(#5b5b63, #a4a4ad); }
    button { display: grid; place-items: center; width: 50px; padding: 0; color: var(--paper); border: 0; background: var(--ink); cursor: pointer; }
    button:focus-visible { outline: 2px solid var(--paper); outline-offset: -6px; }
    @media (prefers-reduced-motion: no-preference) { form { transition: box-shadow .12s steps(3); } }
  </style>
</head>
<body><main>
  <header><svg aria-hidden="true" width="27" height="39" viewBox="0 0 9 13" fill="currentColor"><path d="M0 0h3v5h-3zM6 0h3v5h-3zM3 5h3v3h-3zM0 8h3v5h-3zM6 8h3v5h-3z"/></svg><h1>Havril</h1></header>
  <form id="havril-start" action="https://www.google.com/search">
    <input autofocus name="q" aria-label="Search or enter an address" placeholder="Search or enter an address" autocomplete="off" spellcheck="false">
    <button aria-label="Go"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 9 9" fill="currentColor"><path d="M4 1h1v1h-1zM5 2h1v1h-1zM6 3h1v1h-1zM1 4h7v1h-7zM6 5h1v1h-1zM5 6h1v1h-1zM4 7h1v1h-1z"/></svg></button>
  </form>
</main></body></html>`;

export const NEW_TAB_URL = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);

/** The address a saved tab should open: retired start pages become the current one. */
export function restoredTabURL(url: string) {
  return url && !LEGACY_NEW_TAB_URLS.has(url) ? url : NEW_TAB_URL;
}

/** What typing `input` opens. Nothing typed opens the start page. */
export function normalizeInput(input: string) {
  return resolveNavigationInput(input) ?? NEW_TAB_URL;
}
