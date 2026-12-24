import { randomUUID } from 'node:crypto';
import type { Session } from 'electron';
import type { PermissionRequest } from '../../shared/types';

interface Pending { partition: string; request: PermissionRequest; callback: (allow: boolean) => void }

/** Site permission prompts. One request shows at a time and is answered for that request only. */
export class PermissionPrompts {
  private pending?: Pending;

  constructor(private readonly changed: () => void) {}

  get current() { return this.pending?.request; }

  attach(spaceSession: Session, partition: string) {
    spaceSession.setPermissionRequestHandler((webContents, permission, callback, details) => {
      this.pending?.callback(false);
      let origin = details.requestingUrl || webContents.getURL();
      try { origin = new URL(origin).origin; } catch { origin = 'Unknown site'; }
      this.pending = { partition, request: { id: randomUUID(), permission, origin }, callback };
      this.changed();
    });
  }

  respond(id: string, allow: boolean) {
    if (!this.pending || this.pending.request.id !== id) return;
    const { callback } = this.pending;
    this.pending = undefined;
    callback(Boolean(allow));
    this.changed();
  }

  /** Denies the waiting request, as when the window closes or the app quits. */
  denyPending() {
    this.pending?.callback(false);
    this.pending = undefined;
  }

  /** Denies the waiting request if it came from this partition's Space. */
  denyFrom(partition: string) {
    if (this.pending?.partition !== partition) return;
    this.pending.callback(false);
    this.pending = undefined;
  }

  /** For the capture harness: shows a request no page made. */
  showForCapture(pending: Pending) { this.pending = pending; }
}
