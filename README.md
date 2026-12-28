# Havril Browser

Havril is an independent, local-first, sidebar-first desktop browser inspired by the interaction model of Arc. It is a clean-room implementation and does not contain Arc source code.

## Current milestone

- Real Chromium-backed tabs
- Built-in Ghostery ad and tracker blocking, with YouTube player filtering and per-site controls in each Space
- Spaces with isolated persistent browser sessions; swipe sideways over the sidebar to switch between them
- Swipe right with two fingers over a page to go back, and left to go forward
- Favorites, pinned tabs, recursively nested collapsible folders, and drag-and-drop organization
- Two-page split view with independent pane focus and restored split sessions
- Chromium DevTools for each tab, including the focused pane in split view. Right-click a page and choose **Inspect**, or find **Developer Tools** in the new-tab popup.
- Restoreable tab archive plus folder rename/delete actions
- Background tabs free their memory after an hour without use, and load again where you left them when you open them. Pages with DevTools open, sound, the mini-player, a possible call or unsaved work stay loaded. After 12 hours without use, tabs close into the archive, except pinned tabs, favorites and tabs in folders.
- Close a tab into the archive with its × button, or right-click it for split, favorite, pin, archive, and permanent-close actions
- Automatic native mini-player for actively playing HTML5 video when leaving its tab or the Havril window
- Floating Google Meet calls with live controls when switching tabs
- Sidebar that starts hidden and slides over the page while the pointer is at the window's left edge; the toolbar button keeps it open
- Inline address bar (`⌘L`), find in page (`⌘F`), and a new-tab popup (`⌘T` or `+`) to search, enter an address, switch between recent tabs in the current Space, or run a command. Press `Esc` to dismiss it without creating a tab.
- Pages and the sidebar zoom together (`⌘+`, `⌘−`, `⌘0`), with the same zoom level across spaces and after restart
- System appearance by default, with optional per-space Light and Dark overrides
- Local SQLite storage in the Electron user-data directory
- Local browsing history and a download manager that saves into the system Downloads folder
- Camera and microphone access. Choose **Always allow** to remember the requested devices for that site in the current Space across restarts. **Allow for page** lasts until you reload or leave. Embedded frames ask each time. Remove saved access in **Settings → Camera and microphone**. On macOS, you may also need to allow Havril under **System Settings → Privacy & Security → Camera** and **Microphone**, then quit and reopen Havril.
- Other permissions are one-time requests from the focused tab. Sites can ask to read the clipboard or use your location only after a click or keyboard activation on the page. Ordinary paste works without a prompt. Havril quietly declines requests to protect site storage from eviction.
- Saved passwords and passkeys, encrypted with a key in the macOS keychain: autofill under sign-in fields, offers to save, Touch ID, and Havril's own passkeys for sites that support them
- Import of saved passwords from Arc, Chrome and other Chromium browsers, at every launch if you like, and of passwords and passkeys from password-manager exports
- Settings (`⌘,`) for passwords, browser imports and the mini-player
- Read-only import of the current Arc `StorableSidebar.json` or an archive, preserving Space colors, favorites, pinned/Today placement, nested folder hierarchy, duplicates, and item ordering

## Developer tools

On macOS, use **View → Developer** or the shortcuts below. Drag the divider to resize DevTools. Its ⋮ menu lets you change the dock position or move DevTools into a separate window.

| Action | macOS | Windows and Linux |
| --- | --- | --- |
| Open or close DevTools | ⌘⌥I or F12 | Ctrl+Shift+I or F12 |
| Open the JavaScript Console | ⌘⌥J | Ctrl+Shift+J |
| Pick an element on the page | ⌘⌥C or ⌘⇧C | Ctrl+Shift+C |

## Run it

```bash
npm install
npm run dev
```

Building also compiles a small keychain module with the Xcode command-line tools (`xcode-select --install`). Without them Havril still runs, but it can't import passwords from other browsers on its own.

For a production-style local run:

```bash
npm start
```

To build and install Havril on an Apple-silicon Mac, run

```bash
npm run package:mac
```

Each successful package installs the signed build at `/Applications/Havril.app`. Launch it from Applications or the Dock. If Havril is already running, quit and reopen it to use the update. The build uses an ad-hoc local signature. Distribution-grade signing and notarization require your own Apple Developer identity.

## CI and releases

Pull requests targeting `main` run unit tests and a production build, security scans, the macOS Electron capture tests, and Apple Silicon packaging. The package job skips local installation and uploads a ZIP and SHA-256 checksum. Failed browser checks upload their log and fixture screenshots.

Each push to `main` runs the same four workflows. Once they pass, GitHub Actions publishes the verified ZIP and checksum with generated release notes and a tag pointing to the tested commit. The app is ad-hoc signed and has no Apple notarization.

The release version takes its major and minor numbers from `package.json` and its patch number from the Release workflow run number. With `0.1.0` in the repository, the first two runs build `v0.1.1` and `v0.1.2`. Failed runs can leave gaps. Reruns keep the same version. Version changes happen only in the packaging job's checkout.

## Website sign-in

Havril uses Chromium's reduced desktop user agent across tabs, sign-in popups and service workers. Websites see the bundled Chromium major version. The user agent omits the Havril and Electron version numbers. Each Space keeps its own cookies and site data.

Secure top-level page loads include the same default browser, platform and mobile hints that Chromium supplies to page requests. Havril reads these values from its own engine. It leaves existing hints and custom user agents alone.

If you report a sign-in failure, include the site, time, HTTP status and any error reference shown on the page. Omit cookies, passwords, booking details, request bodies and authentication headers.

## Ad and tracker blocking

Havril enables blocking by default. The shield beside the address shows the number of network requests blocked on the current page. Click it to pause or resume blocking for that hostname in this Space and reload the tab. Settings → General controls blocking across all Spaces. Reload other open pages to apply changes to their styles and player scripts.

Ghostery matches requests locally against EasyList and EasyPrivacy. The first launch works offline using the bundled lists. When blocking is enabled, Havril downloads updates directly from `easylist.to` on first use and then every four days. It keeps the last working filters if an update fails. These downloads contain no browsing history, site cookies or page URLs. Blocked requests are counted in memory.

On YouTube and its privacy-enhanced embeds, Havril also removes ad placements from the initial player data and subsequent player responses. This code ships with Havril. Filter updates cannot install JavaScript. YouTube changes how it serves ads, and some videos may take longer to start. The shield can restore the original player if a video fails.

## Project structure

```
shared/      Code both processes use: data types, the window.northstar API, layout numbers, pure logic.
             It must not import Electron, Node or React. The renderer imports it as @shared/….
electron/    The main process.
  main.ts      App lifecycle only.
  app/         Startup and wiring: profile, menu, services.ts (creates and connects everything), window, IPC.
  browser/     Window and pages: tabs and split view, link previews, overlays, zoom, shortcuts, appearance, Space sessions.
  features/    Mini-player, permissions, downloads, credentials (passwords, passkeys, security keys, imports), Spaces, Arc import.
  db/          Drizzle schemas, browser repositories and the credential vault. Each database can run without Electron.
  preload/     The bridges into Havril's renderers and into web pages.
  native/      keychain.c, the small Node-API module that reads other browsers' keys. scripts/build-native.mjs builds it.
  dev/         The `npm run capture` harness. Production code never imports it.
drizzle/     Versioned SQLite migrations and schema snapshots for the browser and vault.
src/         The renderer: shell/ (toolbar and dialogs), sidebar/, palette/ (⌘T), preview/ (links that open over the page), theme/, components/, styles/.
```

Dependencies point one way: `app` → `features` → `browser` → `db` → `shared`. Each part receives what it needs from `app/services.ts` instead of reaching for globals. Tests sit beside the code they test, and `npm test` runs them all.

## Database changes

Havril uses Drizzle ORM with the synchronous `node:sqlite` driver. Use Node 24 for development. The browser and credential vault each apply their own migrations when opened. Existing profiles upgrade in place. The first migration in each directory uses `IF NOT EXISTS` so it can adopt existing tables. `electron/db/connection.ts` handles missing columns in older browser profiles before that migration runs.

1. Edit the browser tables in `electron/db/schema/browser/` or the vault tables in `electron/db/schema/credentials.ts`.
2. Run `npm run db:generate` and review the generated SQL, especially any table rebuilds. Commit the new migration and snapshot together. Leave previously released migrations unchanged.
3. Run `npm test` to check fresh databases, legacy profiles and credential handling.

Drizzle Kit runs only during development. The app reads the SQL files from `drizzle/` beside `dist-electron/`. The Chromium importer uses SQLite directly to read a copy of another browser's database, whose schema varies by version.

## Design

Havril's interface is built from the blocks in its icon.

- `shared/space-look.ts` turns a Space's theme into its colors, its mark and the block field on the start page. Tests check that text stays readable for any color, strength and appearance.
- `src/styles/tokens.css` holds shared sizes, type and motion. `shared/layout.ts` holds the page corner size and split gap, which the native page views need too.
- `src/components/icons.tsx` draws every icon on a 9 × 9 grid. To add one, add a drawing.
- `electron/browser/new-tab-page.ts` is the start page. Tabs save its address, so when you change it, add the old address to `electron/browser/legacy-new-tab.ts`.

Some motion code comes from Melon, and the typeface is Archivo. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Data ownership

The editable source code is this directory (see [Project structure](#project-structure)). Browser organization, history, and download metadata live in `northstar.sqlite`. Saved passwords and passkeys live in `credentials.sqlite`, with passwords and private keys encrypted by a key in the macOS keychain. Chromium cookies and site storage use per-space Electron session partitions. The Arc importer defaults to the current `StorableSidebar.json`, reads it without modifying Arc, and copies only Space presentation, sidebar hierarchy, favorites, folder names, and HTTP(S) tab titles, URLs, activity times, placement, and ordering. Empty and nested folders are retained. Arc split-view wrappers are imported as adjacent sibling tabs because Havril manages split view independently. The sidebar importer never copies passwords, cookies, encryption keys, sessions, or WebAuthn credentials. Passwords are imported only when you choose a browser profile or a file in the Passwords panel.

Automatic mini-player is enabled by default and can be toggled with the Picture-in-Picture button in the toolbar. It selects the largest visible, actively playing HTML5 video, uses Chromium's native Picture-in-Picture window, and returns the video to its page when the source tab becomes visible again. Sites can disable Picture-in-Picture, and canvas-rendered or some DRM-protected video may not be eligible.

During a Google Meet call, switching tabs moves the meeting into a small, resizable window that stays on top. You can still use Meet's controls there. Select the Meet tab to bring it back, or close the small window to keep the call running in the background. The same Automatic mini-player setting controls both videos and meetings.

See [PASSKEYS.md](PASSKEYS.md) for how Havril stores, fills and imports passwords and passkeys, and which passkeys can't be imported.
