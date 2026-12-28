import { Request, type FiltersEngine } from '@ghostery/adblocker';
import type { Session, WebContents } from 'electron';
import { join } from 'node:path';
import type { BrowserDatabase } from '../../db/database';

const preference = (partition: string) => 'adblock.paused.' + partition;
const hostname = (url: string) => /^https?:\/\//i.test(url) ? URL.parse(url)?.hostname ?? '' : '';

function pausedHosts(value?: string): Set<string> {
  try {
    const hosts: unknown = JSON.parse(value ?? '[]');
    if (Array.isArray(hosts)) return new Set(hosts.filter(host => typeof host === 'string'));
  } catch { /* Ignore a damaged preference. */ }
  return new Set();
}

type Preferences = Pick<BrowserDatabase, 'getPreference' | 'setPreference'>;

/** All Spaces share the same rules. Site choices belong to a Space and counts to a single loaded document. */
export class AdBlocker {
  enabled: boolean;
  private readonly spaces = new WeakMap<Session, { partition: string; paused: Set<string> }>();
  private readonly counts = new WeakMap<WebContents, number>();
  private pending?: NodeJS.Timeout;

  constructor(private readonly db: Preferences, public engine: FiltersEngine, private readonly publish: () => void) {
    this.enabled = db.getPreference('adblock.enabled') !== 'false';
  }

  attach(session: Session, partition: string) {
    if (this.spaces.has(session)) return;
    const paused = pausedHosts(this.db.getPreference(preference(partition)));
    this.spaces.set(session, { partition, paused });
    session.registerPreloadScript({ type: 'frame', filePath: join(__dirname, '../../preload/adblock-preload.js') });
    session.webRequest.onBeforeRequest((details, callback) => {
      let cancel = false;
      try {
        cancel = this.shouldBlock(details, paused);
      } catch {
        // A malformed URL or a tab closed mid-request must never stall navigation.
      }
      callback({ cancel });
      const page = details.webContents;
      if (cancel && page && this.counts.has(page)) {
        this.counts.set(page, this.counts.get(page)! + 1);
        // Avoid publishing a complete browser snapshot for every request in a burst.
        this.pending ??= setTimeout(() => { this.pending = undefined; this.publish(); }, 350);
      }
    });
  }

  private shouldBlock(details: Electron.OnBeforeRequestListenerDetails, paused: Set<string>) {
    const { url, resourceType: type, webContents: page, initiatorOrigin, referrer } = details;
    if (!this.enabled || type === 'mainFrame' || !/^(?:https?|wss?):\/\//i.test(url)) return false;
    // The top-level site's switch controls its frames. Match third-party rules against the frame that made the request.
    const source = (initiatorOrigin !== 'null' && initiatorOrigin) || referrer;
    const top = (paused.size || !source) && page && !page.isDestroyed() ? page.getURL() : '';
    if (paused.size && paused.has(hostname(top) || hostname(source))) return false;
    return this.engine.match(Request.fromRawDetails({ url, sourceUrl: source || top, type })).match;
  }

  watch(page: WebContents) {
    this.counts.set(page, 0);
    page.on('did-start-navigation', event => {
      if (event.isMainFrame && !event.isSameDocument) this.counts.set(page, 0);
    });
  }

  forget(session: Session) {
    const space = this.spaces.get(session);
    if (!space) return;
    space.paused.clear();
    this.db.setPreference(preference(space.partition), '[]');
  }

  enabledFor(page: WebContents) {
    const host = hostname(page.getURL());
    const space = this.spaces.get(page.session);
    return this.enabled && !!host && !!space && !space.paused.has(host);
  }

  status(page?: WebContents) {
    return {
      enabled: this.enabled,
      host: page ? hostname(page.getURL()) : '',
      active: !!page && this.enabledFor(page),
      blocked: page ? this.counts.get(page) ?? 0 : 0
    };
  }

  setEnabled(enabled: boolean) {
    this.db.setPreference('adblock.enabled', String(enabled));
    this.enabled = enabled;
    this.publish();
  }

  toggleSite(page: WebContents, expectedHost: string) {
    const space = this.spaces.get(page.session);
    const host = hostname(page.getURL());
    if (!this.enabled || !space || !host || host !== expectedHost) return;
    if (!space.paused.delete(host)) space.paused.add(host);
    this.db.setPreference(preference(space.partition), JSON.stringify([...space.paused]));
    page.reload();
    this.publish();
    return !space.paused.has(host);
  }

  styles(page: WebContents, url: string, tokens?: { ids: string[]; classes: string[] }) {
    if (!this.enabledFor(page) || !hostname(url)) return;
    const { hostname: host, domain } = Request.fromRawDetails({ url, type: 'mainFrame' });
    return this.engine.getCosmeticsFilters({
      url, hostname: host, domain, getInjectionRules: false, getExtendedRules: false,
      getBaseRules: !tokens, getRulesFromHostname: !tokens, getRulesFromDOM: !!tokens,
      classes: tokens?.classes, ids: tokens?.ids
    }).styles;
  }
}
