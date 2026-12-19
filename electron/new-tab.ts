// The native page view is transparent here so the active space's glass shows through.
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

export const NEW_TAB_URL = 'data:text/html;charset=utf-8,' + encodeURIComponent(html);
