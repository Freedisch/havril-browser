import type { NorthstarAPI } from '@shared/api';

// The preload (electron/preload/preload.ts) adds this to every Havril renderer.
declare global {
  interface Window { northstar: NorthstarAPI }
}

export {};
