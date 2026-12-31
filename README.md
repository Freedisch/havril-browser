# Havril Browser

Havril is a local-first, Chromium-based browser for macOS. Organize tabs in an Arc-inspired sidebar and use Spaces to keep work and personal accounts separate.

[Download for Apple silicon](https://github.com/Freedisch/havril-browser/releases/latest) · [Watch the 43-second demo](docs/havril-demo.mp4?raw=true)

[![Havril’s sidebar opening over a GitHub page](docs/havril-preview.webp)](docs/havril-demo.mp4?raw=true)

## Getting started

Unzip the download and drag **Havril** into **Applications**. The app uses an ad hoc signature and hasn’t been notarized by Apple.

- Move the pointer to the left edge of the window to reveal the sidebar.
- Press **⌘T** to search the web, switch tabs, or run a command.
- To copy your Spaces, favorites, folders, and tabs from Arc, press **⌘T** and choose **Import from Arc**.
- Right-click a tab and choose **Open in split** to see two pages side by side.
- Click the shield to pause or resume ad and tracker blocking for a site.

## Run from source

Use Node.js 24 and run these commands from the project folder.

```sh
npm ci
npm run dev
```

Run `npm test` to check your changes or `npm run package:mac` to build and install Havril on an Apple silicon Mac.

[Passwords and passkeys](PASSKEYS.md) · [Roadmap](ROADMAP.md) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md)
