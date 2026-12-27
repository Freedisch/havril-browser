import { app, session, type Session, type WebContents } from 'electron';
import { configureBrowserSession, readClientHints, type ClientHints } from './user-agent';

/** Each Space keeps its own cookies and site data in a persistent Chromium partition. */
export function spacePartition(spaceId: string) { return `persist:northstar-space-${spaceId}`; }

/** Sets up each Space's session once, the first time one of its pages opens. */
export class SpaceSessions {
  private readonly configured = new Set<string>();
  private hints: ClientHints;

  constructor(
    private readonly setup: (session: Session, partition: string) => void,
    private readonly cleanup: (session: Session) => void
  ) {}

  async initialize(shell: WebContents) {
    this.hints = await readClientHints(shell);
  }

  ensure(partition: string) {
    if (this.configured.has(partition)) return;
    const space = session.fromPartition(partition);
    configureBrowserSession(space, app.getLocale(), this.hints);
    this.setup(space, partition);
    this.configured.add(partition);
  }

  /** After a Space is deleted, a new Space must not reuse its setup. */
  forget(partition: string) {
    this.cleanup(session.fromPartition(partition));
    this.configured.delete(partition);
  }
}
