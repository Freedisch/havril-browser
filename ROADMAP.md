# Havril roadmap

## Implemented

- Chromium-backed tabs in sandboxed `WebContentsView` instances
- Sidebar-first navigation, spaces, pinned tabs, command bar, and keyboard shortcuts
- Favorites, collapsible folders, drag-and-drop moves, and tab reordering
- Two-page split view with focused-pane navigation and session restoration
- Restoreable tab archive
- Unloading of unused background tabs, and closing them into the archive after 12 hours
- Tab context menus plus folder rename/delete operations
- Per-space persistent Chromium sessions
- SQLite-backed browser organization and session restoration
- Read-only Arc sidebar import with favorites and nested-folder resolution
- Local history and download persistence with a visible download panel
- Find in page, page zoom, and keyboard shortcuts
- One-request-only site permission prompts
- Encrypted password and passkey storage with autofill, save prompts, Touch ID, and Havril's own WebAuthn authenticator
- Password import from Chromium browser profiles and CSV exports; passkey import from Bitwarden, KeePassXC and CXF exports
- Reproducible Apple-silicon `.app` packaging and local ad-hoc signing

## Next milestones

1. Arc profile mapping plus optional bookmark/history import from Chromium databases.
2. Incognito sessions, multiple windows, and Little Arc-style quick windows.
3. Export/backup, including passwords and passkeys, encrypted sync owned by the user, crash recovery, and automatic updates.
4. Extension compatibility evaluation and a documented security review before daily use.

Cookies and session tokens remain intentionally outside migration. Passwords and passkeys are imported only when the user asks, from the Passwords panel.
