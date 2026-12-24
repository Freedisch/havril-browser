// Keep the previous data URL recognizable when restoring saved tabs.
const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>New Tab</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      color: #f4fbff;
      font: 14px -apple-system, BlinkMacSystemFont, sans-serif;
    }
    main { text-align: center; padding: 18px; }
    h1 {
      margin: 0;
      font: 500 clamp(54px, 8vw, 92px)/1.1 Georgia, serif;
      letter-spacing: -.075em;
      text-shadow: 0 2px 18px rgb(7 28 44 / 30%);
    }
    p { margin: 18px 0 0; color: #e0edf3; }
    kbd {
      display: inline-block;
      margin: 0 2px;
      padding: 3px 7px;
      border-radius: 6px;
      border: 1px solid rgb(232 251 255 / 28%);
      background: rgb(229 251 255 / 11%);
      box-shadow: inset 0 1px rgb(255 255 255 / 16%);
      color: white;
      font: inherit;
    }
  </style>
</head>
<body><main><h1>Havril</h1><p>Press <kbd>⌘ L</kbd> to go somewhere.</p></main></body>
</html>`;

const LEGACY_GLASS_TAB_URL = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);

// The start page before the block design.
const roundedHtml = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>New Tab</title>
  <style>
    * { box-sizing: border-box; }
    :root { color-scheme: light dark; font-family: "Avenir Next", system-ui, sans-serif; }
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; color: light-dark(#192e40, #f3f7fa); }
    main { width: min(460px, calc(100vw - 32px)); padding-bottom: 5vh; }
    h1 { margin: 0 0 25px; text-align: center; font-size: clamp(32px, 5vw, 48px); line-height: 1.15; font-weight: 600; letter-spacing: -.055em; }
    form {
      display: flex; align-items: center; gap: 12px; padding: 8px 9px 8px 17px;
      border: 1px solid light-dark(#677d8c55, #d6f1ff48); border-radius: 17px;
      background: light-dark(#ffffffa8, #213343bf); box-shadow: inset 0 1px #ffffff38, 0 6px 24px #132a3c15;
    }
    form:focus-within { outline: 2px solid light-dark(#58758488, #b6d6e477); outline-offset: 3px; }
    input { flex: 1; min-width: 0; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; font-size: 16px; line-height: 1.5; }
    input::placeholder { color: light-dark(#455c6b, #c0d0db); }
    svg { flex: none; }
    button { display: grid; place-items: center; height: 34px; width: 34px; color: inherit; border: 0; border-radius: 10px; background: light-dark(#1c435316, #d0e7f518); cursor: pointer; }
    @media (prefers-reduced-transparency: reduce) { form { background: light-dark(#f7fafb, #223647); } }
  </style>
</head>
<body><main>
  <h1>Havril</h1>
  <form id="havril-start" action="https://www.google.com/search">
    <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/></svg>
    <input autofocus name="q" aria-label="Search or enter an address" placeholder="Search or enter an address" autocomplete="off" spellcheck="false">
    <button aria-label="Go"><svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12h15m-6-6 6 6-6 6"/></svg></button>
  </form>
</main></body></html>`;

const LEGACY_ROUNDED_TAB_URL = 'data:text/html;charset=utf-8,' + encodeURIComponent(roundedHtml);

// The first start pages, which named the browser.
function legacyNamedTabURL(name: string) {
  return 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><head><title>New Tab</title><meta name="color-scheme" content="dark"><style>body{margin:0;background:#16151b;color:#eee;font:16px system-ui;display:grid;place-items:center;height:100vh}main{text-align:center}h1{font-size:38px;margin:0 0 10px}p{color:#999}</style></head><body><main><h1>${name}</h1><p>Press ⌘L to go somewhere.</p></main></body></html>`);
}

/** Every start page address tabs may still have saved. They open the current start page instead. */
export const LEGACY_NEW_TAB_URLS: ReadonlySet<string> = new Set([
  LEGACY_ROUNDED_TAB_URL, LEGACY_GLASS_TAB_URL, legacyNamedTabURL('Havril'), legacyNamedTabURL('Northstar')
]);
