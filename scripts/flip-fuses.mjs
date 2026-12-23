// Turns off Electron features that would let another program run code as Havril. The packaged app is what macOS
// trusts when the user chooses "Always Allow" for a browser's keychain key, so only Havril's own code may run in it.
// Run on the packaged app before signing it; package:mac does that.
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses';

const app = process.argv[2];
if (!app) throw new Error('Usage: node scripts/flip-fuses.mjs <path to Havril.app>');
await flipFuses(app, {
  version: FuseVersion.V1,
  // `ELECTRON_RUN_AS_NODE=1 Havril …` would run any script as Havril.
  [FuseV1Options.RunAsNode]: false,
  // So would NODE_OPTIONS=--require …, and --inspect would let a debugger in.
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false
});
