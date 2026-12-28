import { randomUUID } from 'node:crypto';
import type { Session, WebContents } from 'electron';
import type { PermissionRequest } from '../../shared/types';

interface Pending {
  partition: string;
  owner?: WebContents; // Only the capture fixture has no page.
  request: PermissionRequest;
  callback: (allow: boolean) => void;
}

const needsInteraction = new Set([
  'clipboard-read', 'clipboard-sanitized-write', 'geolocation', 'geolocation-approximate'
]);
const interactionWindowMs = 1500;

/** One question at a time, for the focused page only. No site gets a standing grant. */
export class PermissionPrompts {
  private pending?: Pending;
  private interaction?: { page: WebContents; expires: number };
  private readonly calls = new WeakSet<WebContents>();

  constructor(
    private readonly changed: () => void,
    private readonly focusedPage: () => WebContents | undefined,
    private readonly now = () => performance.now()
  ) {}

  get current() { return this.pending?.request; }

  /** The user let this page use the camera or microphone, and it has not navigated since. */
  mayBeInCall(page: WebContents) { return this.calls.has(page); }

  /** Electron's request details don't include user activation. Count native page input only, never tab selection. */
  watchPage(page: WebContents) {
    const activate = () => { this.interaction = { page, expires: this.now() + interactionWindowMs }; };
    const forget = () => {
      if (this.interaction?.page === page) this.interaction = undefined;
    };
    const cancel = () => {
      forget();
      if (this.pending?.owner === page) this.denyPending();
    };

    page.on('before-mouse-event', (_event, mouse) => {
      if (mouse.type !== 'mouseDown') return;
      if (mouse.button === 'left') activate();
      else forget();
    });
    page.on('before-input-event', (_event, input) => {
      if (input.type !== 'keyDown') return;
      if (!input.isAutoRepeat && !input.meta && !input.control && !input.alt
        && (input.key === 'Enter' || input.key === ' ')) activate();
      else forget(); // Typing or using native Paste after clicking a field is not a request for site access.
    });
    // Clicking the sidebar to answer takes keyboard focus away from the page.
    page.on('blur', forget);
    page.on('focus', () => {
      if (this.pending?.owner && this.pending.owner !== page) this.denyPending();
    });
    page.on('did-start-navigation', ({ isMainFrame, isSameDocument }) => {
      if (isMainFrame && !isSameDocument) cancel();
    });
    page.on('did-navigate', cancel);
    page.on('did-navigate', () => this.calls.delete(page));
    page.on('render-process-gone', cancel);
    page.once('destroyed', cancel);
  }

  attach(spaceSession: Session, partition: string) {
    const focusedOrigin = (page: WebContents | null, url: string) => {
      if (!page || page !== this.focusedPage() || !page.isFocused()) return;
      const origin = URL.parse(url)?.origin;
      if (origin && origin !== 'null') return origin;
    };
    // Chromium requires user activation for ordinary fullscreen, including the player's F shortcut.
    // Never grant the separate permission to enter fullscreen without a gesture.
    spaceSession.setPermissionCheckHandler((page, permission, origin) =>
      permission === 'fullscreen' && !!focusedOrigin(page, origin));
    spaceSession.setPermissionRequestHandler((page, permission, callback, details) => {
      if (permission === 'automatic-fullscreen') return callback(false);
      // Declining eviction protection leaves ordinary cookies and site storage intact.
      if (permission === 'persistent-storage' || permission === 'deprecated-sync-clipboard-read') return callback(false);
      const origin = focusedOrigin(page, details.requestingUrl);
      if (!origin) return callback(false);
      if (permission === 'fullscreen') {
        this.interaction = undefined;
        return callback(true);
      }

      if (needsInteraction.has(permission)) {
        if (!details.isMainFrame || this.interaction?.page !== page || this.now() >= this.interaction.expires) {
          return callback(false);
        }
        this.interaction = undefined;
        // A user-initiated copy can write sanitized content. Reading still requires an explicit answer.
        if (permission === 'clipboard-sanitized-write') return callback(true);
      }

      // Never replace a question while the user is about to answer it.
      if (this.pending) return callback(false);
      this.pending = { partition, owner: page, request: { id: randomUUID(), permission, origin }, callback };
      this.changed();
    });
  }

  respond(id: string, allow: boolean) {
    if (!this.pending || this.pending.request.id !== id) return;
    const { owner, request, callback } = this.pending;
    this.pending = undefined;
    const allowed = allow === true && (!owner || (owner === this.focusedPage() && !owner.isDestroyed()));
    if (allowed && owner && request.permission === 'media') this.calls.add(owner);
    callback(allowed);
    this.changed();
  }

  denyPending() {
    this.interaction = undefined;
    if (this.pending) this.respond(this.pending.request.id, false);
  }

  denyFrom(partition: string) {
    if (this.pending?.partition === partition) this.denyPending();
  }

  /** For the capture harness: shows a request no page made. */
  showForCapture(pending: Pending) { this.pending = pending; }
}
