# Northstar

Northstar is an independent, local-first, sidebar-first desktop browser inspired by the interaction model of Arc. It is a clean-room implementation and does not contain Arc source code.

## Current milestone

- Real Chromium-backed tabs
- Spaces with isolated persistent browser sessions
- Favorites, pinned tabs, collapsible folders, and drag-and-drop organization
- Two-page split view with independent pane focus and restored split sessions
- Restoreable tab archive plus folder rename/delete actions
- Right-click or use a tab’s ellipsis menu for split, favorite, pin, archive, and permanent-close actions
- Command bar (`⌘L`), find in page (`⌘F`), new tab (`⌘T`), navigation, reload, zoom, and session restoration
- Local SQLite storage in the Electron user-data directory
- Local browsing history and a download manager that saves into the system Downloads folder
- Visible, one-request-only site permission prompts with deny as an explicit option
- Read-only import of Arc `StorableSidebar*.json` archives (spaces, favorites, folders, tab titles/URLs, and pinned state)

## Run it

```bash
npm install
npm run dev
```

For a production-style local run:

```bash
npm start
```

To compile a standalone Apple-silicon macOS app:

```bash
npm run package:mac
open release/Northstar-darwin-arm64/Northstar.app
```

The packaging command applies an ad-hoc local signature so the app is runnable on this Mac. Distribution-grade signing and notarization require your own Apple Developer identity.

## Data ownership

The editable source code is this directory; renderer code is in `src/` and the Electron/Chromium runtime is in `electron/`. Browser organization, history, and download metadata live in `northstar.sqlite`. Chromium cookies and site storage use per-space Electron session partitions. The Arc importer reads a user-selected sidebar archive and copies only space names, favorites, folder names, and HTTP(S) tab titles, URLs, activity times, and pinned state. Passwords, cookies, encryption keys, and WebAuthn credentials are never copied silently.

See [PASSKEYS.md](PASSKEYS.md) for supported WebAuthn security-key behavior and the macOS limitation affecting third-party platform passkeys.
