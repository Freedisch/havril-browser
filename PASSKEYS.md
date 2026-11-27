# Passkeys in Northstar

Northstar supports WebAuthn account selection when a roaming authenticator or security key returns discoverable credentials. Private keys remain in the authenticator; Northstar receives only the selected public credential result.

## macOS platform-passkey limitation

Electron's Apple platform-passkey integration requires a provisioned Associated Domains entitlement and an `apple-app-site-association` file hosted by each relying-party website. The website must explicitly list the signed Northstar application identifier. An ad-hoc, general-purpose browser cannot create that association for third-party domains such as `google.com`.

As a result, existing iCloud Keychain, 1Password, or Google platform passkeys for Google cannot be surfaced by this local Northstar build. On Google's sign-in page, use **Try another way** and select an available Google Prompt, password, recovery method, or compatible external security key. Credentials must not be copied from another browser profile.

Distribution-grade platform-passkey support would require an Apple Developer identity, provisioning profile, and cooperation from every relying-party domain; signing Northstar alone is not sufficient.
