// Builds Havril's native keychain module (electron/native/keychain.c) into dist-electron/native/keychain.node.
// It uses Node-API, so the one build loads in Node (for tests) and in Electron. It needs the Xcode command-line tools.
// Without them Havril still runs: it then reads other browsers' keys through Apple's `security` tool, and only
// when the user asks to import.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const source = join(root, 'electron/native/keychain.c');
const output = join(root, 'dist-electron/native/keychain.node');

if (process.platform !== 'darwin') process.exit(0);
const headers = join(dirname(process.execPath), '../include/node');
if (!existsSync(join(headers, 'node_api.h'))) {
  console.warn(`Skipping the native keychain module: no Node-API headers in ${headers}.`);
  process.exit(0);
}
mkdirSync(dirname(output), { recursive: true });
try {
  execFileSync('/usr/bin/clang', [
    '-bundle', '-undefined', 'dynamic_lookup', '-arch', 'arm64', '-arch', 'x86_64', '-mmacosx-version-min=12.0',
    '-O2', '-Wall', '-Werror', '-DNAPI_VERSION=8', `-I${headers}`, source,
    '-framework', 'Security', '-framework', 'CoreFoundation', '-o', output
  ], { stdio: 'inherit' });
} catch {
  console.warn('Skipping the native keychain module: clang failed. Install the Xcode command-line tools with `xcode-select --install`.');
  process.exit(0);
}
