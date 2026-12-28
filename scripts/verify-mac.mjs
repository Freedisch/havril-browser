// Check the final signed bundle, including the actual fuse values in the Electron framework.
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { extractFile, listPackage } from '@electron/asar';
import { FuseState, FuseV1Options, getCurrentFuseWire } from '@electron/fuses';

const [, , app, version] = process.argv;
if (!app || !version) throw new Error('Expected the app path and version');
execFileSync('codesign', ['--verify', '--deep', '--strict', '--verbose=2', app], { stdio: 'inherit' });
const plist = join(app, 'Contents/Info.plist');
const appVersion = execFileSync('plutil', ['-extract', 'CFBundleShortVersionString', 'raw', plist], { encoding: 'utf8' });
assert.equal(appVersion.trim(), version);
for (const key of ['NSCameraUsageDescription', 'NSMicrophoneUsageDescription']) {
  const reason = execFileSync('plutil', ['-extract', key, 'raw', plist], { encoding: 'utf8' });
  assert.ok(reason.trim(), `Empty privacy description: ${key}`);
}

const archive = join(app, 'Contents/Resources/app.asar');
const files = listPackage(archive);
const manifest = JSON.parse(extractFile(archive, 'package.json').toString('utf8'));
assert.equal(manifest.version, version);
for (const file of [manifest.main, 'dist-renderer/index.html', 'dist-electron/native/keychain.node',
  'dist-electron/electron/preload/adblock-preload.js', 'filters/easylist.txt.gz', 'filters/easyprivacy.txt.gz']) {
  assert.ok(files.includes('/' + file), `Missing ${file}`);
}
for (const binary of [join(app, 'Contents/MacOS/Havril'), join(archive + '.unpacked', 'dist-electron/native/keychain.node')]) {
  execFileSync('lipo', [binary, '-verify_arch', 'arm64'], { stdio: 'inherit' });
}
for (const file of ['dist-electron/electron/dev', '.github', '.gitleaksignore', 'scripts', 'src', 'electron', 'shared']) {
  assert.ok(!files.includes('/' + file), `Unexpected development file: ${file}`);
}
assert.deepEqual(files.filter(file => file.endsWith('.test.js')), [], 'The app must exclude compiled tests');

const fuses = await getCurrentFuseWire(app);
for (const name of ['RunAsNode', 'EnableNodeOptionsEnvironmentVariable', 'EnableNodeCliInspectArguments']) {
  assert.equal(fuses[FuseV1Options[name]], FuseState.DISABLE, `Electron fuse ${name} must be disabled`);
}
console.log(`Verified Havril ${version}`);
