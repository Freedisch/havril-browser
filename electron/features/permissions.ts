import { randomUUID } from 'node:crypto';
import type { Session, WebContents } from 'electron';
import type { MediaType, PermissionAnswer, PermissionRequest } from '../../shared/types';
import type { SavedMediaPermissions } from './saved-media';

interface Pending {
  partition: string;
  owner?: WebContents; // Only the capture fixture has no page.
  request: PermissionRequest;
  callback: (allow: boolean) => void;
  systemDevices?: MediaType[];
  askingSystem?: boolean;
}

const needsInteraction = new Set([
  'clipboard-read', 'clipboard-sanitized-write', 'geolocation', 'geolocation-approximate'
]);
const interactionWindowMs = 1500;

/** Only the focused page can ask. Remember device access only when the user explicitly chooses it. */
export class PermissionPrompts {
  private pending?: Pending;
  private interaction?: { page: WebContents; expires: number };
  private readonly calls = new WeakSet<WebContents>();
  private readonly media = new WeakMap<WebContents, { origin: string; devices: Set<MediaType> }>();

  constructor(
    private readonly changed: () => void,
    private readonly focusedPage: (systemDialog?: boolean) => WebContents | undefined,
    private readonly askForMediaAccess: (device: 'camera' | 'microphone') => Promise<boolean>,
    readonly savedMedia: SavedMediaPermissions,
    private readonly systemAllowsMedia: (type: MediaType) => boolean,
    private readonly now = () => performance.now()
  ) {}

  get current() { return this.pending?.askingSystem ? undefined : this.pending?.request; }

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
    const reset = () => {
      this.calls.delete(page);
      this.media.delete(page);
      cancel();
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
    page.on('did-navigate', reset);
    page.on('render-process-gone', reset);
    page.once('destroyed', reset);
  }

  attach(spaceSession: Session, partition: string) {
    const focusedOrigin = (page: WebContents | null, url: string) => {
      if (!page || page !== this.focusedPage() || !page.isFocused()) return;
      const origin = URL.parse(url)?.origin;
      if (origin && origin !== 'null') return origin;
    };
    // Chromium requires user activation for ordinary fullscreen, including the player's F shortcut.
    // Never grant the separate permission to enter fullscreen without a gesture.
    spaceSession.setPermissionCheckHandler((page, permission, url, details) => {
      if (permission === 'fullscreen') return !!focusedOrigin(page, url);
      if (permission !== 'media' || !page || !details.isMainFrame) return false;
      const { mediaType, securityOrigin } = details;
      const origin = URL.parse(url)?.origin;
      if (!origin || (securityOrigin && origin !== URL.parse(securityOrigin)?.origin)
        || (mediaType !== 'audio' && mediaType !== 'video')) return false;
      const grant = this.media.get(page);
      return (grant?.origin === origin && grant.devices.has(mediaType))
        || (this.savedMedia.has(partition, origin, mediaType) && this.systemAllowsMedia(mediaType));
    });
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
      const request: PermissionRequest = { id: randomUUID(), permission, origin };
      const pending: Pending = { partition, owner: page, request, callback };
      if (permission === 'media') {
        if (!('mediaTypes' in details) || !details.mediaTypes?.length
          || details.mediaTypes.some(type => type !== 'audio' && type !== 'video')
          || (details.securityOrigin && URL.parse(details.securityOrigin)?.origin !== origin)) return callback(false);
        // A meeting can open the same device several times, including when switching inputs.
        // Embedded frames still have to ask every time.
        const grant = details.isMainFrame ? this.media.get(page) : undefined;
        const devices = details.mediaTypes.filter(type => grant?.origin !== origin || !grant.devices.has(type));
        const saved = (type: MediaType) => details.isMainFrame && this.savedMedia.has(partition, origin, type);
        request.mediaTypes = devices.filter(type => !saved(type));
        request.forPage = details.isMainFrame;
        pending.systemDevices = devices.filter(type => !saved(type) || !this.systemAllowsMedia(type));
        if (!pending.systemDevices.length) {
          this.calls.add(page);
          return callback(true);
        }
        // A saved site may still need a native prompt after an OS permission change.
        if (!request.mediaTypes.length) {
          this.pending = pending;
          return void this.respond(request.id, true);
        }
      }
      this.pending = pending;
      this.changed();
    });
  }

  async respond(id: string, answer: PermissionAnswer) {
    const pending = this.pending;
    if (!pending || pending.askingSystem || pending.request.id !== id) return;
    const { owner, request, callback } = pending;
    const valid = () => !owner || (!owner.isDestroyed() && owner === this.focusedPage(pending.askingSystem));
    if (!valid()) return this.denyPending();
    const remember = answer === 'always' && request.permission === 'media' && request.forPage === true;
    let allowed = answer === true || remember;
    let decision = request.mediaTypes;
    if (allowed && owner && pending.systemDevices) {
      pending.askingSystem = true;
      this.changed();
      decision = pending.systemDevices;
      for (const type of pending.systemDevices) {
        try {
          allowed = await this.askForMediaAccess(type === 'audio' ? 'microphone' : 'camera');
        } catch {
          allowed = false;
        }
        // The native sheet can outlive the requesting page or even the entire window.
        if (this.pending !== pending) return;
        if (!valid()) return this.denyPending();
        if (!allowed) {
          // A combined call fails together, but macOS only rejected this device.
          decision = [type];
          break;
        }
      }
    }
    this.pending = undefined;
    if (allowed && remember && owner && request.mediaTypes) {
      try {
        this.savedMedia.remember(pending.partition, request.origin, request.mediaTypes);
      } catch {
        allowed = false;
        console.error('Could not save camera or microphone permission');
      }
    }
    if (owner && decision) {
      if (allowed) this.calls.add(owner);
      if (request.forPage) {
        if (allowed && !remember && request.mediaTypes?.length) {
          const previous = this.media.get(owner);
          const devices = previous?.origin === request.origin ? previous.devices : new Set<MediaType>();
          for (const type of request.mediaTypes) devices.add(type);
          this.media.set(owner, { origin: request.origin, devices });
        }
        owner.send('browser:media-permission', decision, allowed ? 'granted' : 'denied');
      }
    }
    callback(allowed);
    this.changed();
  }

  windowBlurred() {
    // macOS takes focus while it asks for device access.
    this.interaction = undefined;
    if (!this.pending?.askingSystem) this.denyPending();
  }

  denyPending() {
    this.interaction = undefined;
    if (!this.pending) return;
    const { callback } = this.pending;
    this.pending = undefined;
    callback(false);
    this.changed();
  }

  denyFrom(partition: string) {
    if (this.pending?.partition === partition) this.denyPending();
  }

  /** For the capture harness: shows a request no page made. */
  showForCapture(pending: Pending) { this.pending = pending; }
}
