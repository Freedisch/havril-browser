# Passwords and passkeys in Havril

Havril saves your passwords and passkeys, fills them into sign-in pages, and imports the ones you already have. Everything stays on this Mac.

## Where they are kept

Saved credentials live in `credentials.sqlite`, next to `northstar.sqlite` in Havril's user-data directory. Passwords and passkey private keys are encrypted with a key that macOS keeps in your login keychain under **Havril Safe Storage**. Sites, usernames and passkey account names are stored unencrypted, so the list can be shown without unlocking anything.

- The first time Havril saves a credential, macOS asks to let Havril use its keychain item. With the local ad-hoc signature, a rebuilt Havril may ask again.
- If the **Havril Safe Storage** keychain item is deleted, the saved passwords and passkeys can no longer be decrypted.
- There is no sync or export yet. Passkeys created in Havril exist only in this Havril profile, so keep another way to sign in to those sites.

## Passwords

- **Filling.** When you focus a sign-in field, a menu under it lists the passwords saved for the site. Pick one with a click, or with ↓ and Return. Passwords saved for the exact address come first, then those for other addresses on the same site, such as `accounts.example.com` for `www.example.com`. A password saved on an `https` page is never offered on an `http` page.
- **Saving.** After you send a sign-in form, the sidebar offers to save the password, or to update a saved one that changed. **Never for this site** stops the offers. Sign-ins that ask for the username and the password on separate pages are recognised.
- **Managing.** Open the Passwords panel with the key button at the bottom of the sidebar, or the **Passwords** command in the new-tab palette (`⌘T`). There you can search, copy, show, edit and delete passwords. On a Mac with Touch ID, showing or copying a password asks for Touch ID; one check covers the next minute. On a Mac without Touch ID, Havril can't ask. A copied password is cleared from the clipboard after a minute, unless you have copied something else since.

## Settings

Open Settings with `⌘,`, the gear at the bottom of the sidebar, **Havril › Settings…**, or **Settings** in the new-tab palette. Changes apply as you make them.

- **Fill passwords in sign-in fields.** Turned off, the menu under sign-in fields no longer lists passwords. Passkeys a site asks for still show.
- **Offer to save passwords.**
- **Ask for Touch ID to show or copy a password.** On by default, on Macs with Touch ID. Passkeys always ask, whatever this says.
- **Import from other browsers.** Choose browser profiles, import from them now, and have Havril import new passwords each time it opens. See [Importing automatically](#importing-automatically).
- **Never offer to save on.** The sites you chose **Never** for. Remove one to get offers there again.

The page never receives a password until you pick one. Havril decides which passwords a page may see from the page's address, as known to Havril's main process. The page itself can't claim another site's address.

## Passkeys

Havril is its own passkey provider. It creates passkeys, keeps them, and signs in with them.

- **Creating.** When a site offers to create a passkey, the sidebar asks first. After you confirm with Touch ID, Havril creates a P-256 or Ed25519 key, whichever the site lists first, and saves it.
- **Signing in.** Havril offers passkeys in two places: in the sidebar when a site asks for one, and in the menu under a username field when the site supports passkey autofill (`autocomplete="username webauthn"`). Like Apple's and Google's passkeys, every sign-in asks for Touch ID, whatever the site prefers.
- **Security keys.** The sidebar cards for creating a passkey and signing in with one can send the request to a security key instead. Chromium's own WebAuthn and its security-key picker then handle it. Requests that ask only for a security key go there directly.
- **When Havril steps aside.** On a Mac without Touch ID, Havril still works with sites that don't require verifying the user. Sites that do require it are sent to a security key. Sign-in frames embedded from another site are always handled by Chromium, which applies the permissions the embedding page gave them.

Sites check Havril's passkeys the way they check any other passkey. Each passkey records which site created it, and signs only for that site.

## Importing

Open the Passwords panel and choose **Import**, or use Settings.

**From another browser.** Havril lists the Arc, Chrome, Brave, Edge, Vivaldi, Opera and Chromium profiles it finds on this Mac. To read a browser's saved passwords, Havril needs that browser's key from your keychain, for example **Arc Safe Storage**, and macOS asks you first. Havril reads a copy of the browser's password file and never changes it. Sites marked "never save" in that browser, and Android app passwords, aren't imported.

### Importing automatically

The first time Havril opens and finds other browsers with saved passwords, the sidebar offers to import them:
- **Import** brings them in now, and again each time Havril opens.
- **Choose…** opens Settings so you can pick the profiles.
- **Not now** dismisses the offer. You can turn importing on later in Settings.

Each time Havril opens, it checks whether the password files of the profiles chosen in Settings changed since the last import. Only those profiles are read, so an ordinary launch doesn't touch the keychain. A short notice shows when anything new arrived. Only passwords come in this way.

**The macOS prompt.** macOS asks once for each browser:
- **Allow** grants access once, so macOS asks again at the next launch. Pressing Return after typing your password chooses Allow.
- **Always Allow** stops the prompts.
- **Deny** takes that browser off the list, so Havril stops asking. Check it again in Settings to resume.

**What Always Allow trusts.** Havril reads browser keys with its own small keychain module (`electron/native/keychain.c`), so macOS names Havril in the prompt and **Always Allow** trusts Havril alone.
- Havril never uses Apple's `security` tool for this. **Always Allow** given to `security` would let any program read the key through it.
- The packaged app turns off Electron's ways to run other code inside it: `ELECTRON_RUN_AS_NODE`, `NODE_OPTIONS` and `--inspect` (see `scripts/flip-fuses.mjs`). It also refuses to start with remote debugging.
- With the local ad-hoc signature, macOS treats each rebuild as a new app, so it asks again after `npm run package:mac`.
- Someone who can change the files inside `/Applications/Havril.app` could still act as Havril. Closing that gap needs a signed, notarized build.

If the keychain module wasn't built (it needs the Xcode command-line tools), Havril can't import on its own. Imports you start from the Passwords panel then use the `security` tool. In that case choose **Allow**, not **Always Allow**.

**From a file.** Supported formats:

| Source | File |
| --- | --- |
| Chrome, Arc, Edge, Brave | Password export (CSV) |
| Safari or the Passwords app | **File › Export Passwords…** (CSV) |
| Firefox, 1Password, Bitwarden, Proton Pass, KeePassXC, Dashlane, and others | Password CSV |
| Bitwarden | Unencrypted JSON export, which includes passkeys |
| KeePassXC | A passkey exported as `.passkey` |
| Password managers that support the FIDO Credential Exchange Format | Unencrypted CXF JSON, which includes passwords and passkeys |

Export files hold your passwords without encryption. After importing one, Havril offers to move it to the Trash.

Importing the same data again is safe. Entries Havril already has are skipped, and a password that changed more recently in the import replaces the saved one.

### Passkeys that can't be imported

Passkeys kept in **iCloud Keychain** can't be exported to a file. This includes those saved by Safari, by Arc, or by Chrome when it saves to iCloud Keychain. Passkeys kept in **Google Password Manager** can't be exported either. Havril can't import them.

- On macOS 26 and iOS 26, Apple's Passwords app can move passkeys directly into another password manager app. If that app can then export them without encryption, in Bitwarden JSON or CXF, Havril can import that file. Whether this works depends on the password manager, so check its export options.
- Otherwise, sign in to the site another way and create a new passkey in Havril. Most sites allow several passkeys per account.

## Why Havril doesn't use Apple's passkeys

Electron can show Apple's platform passkeys only in an app signed with an Apple Developer identity and a provisioned Associated Domains entitlement. Each website must also list that signed app in its `apple-app-site-association` file. A general-purpose browser can't get that from third-party sites such as `google.com`, so Havril provides its own passkeys instead.
