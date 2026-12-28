import { session, type Session } from 'electron';

/** Each Space keeps its own cookies and site data in a persistent Chromium partition. */
export function spacePartition(spaceId: string) { return `persist:northstar-space-${spaceId}`; }

/** Sets up each Space's session once, the first time one of its pages opens. */
export class SpaceSessions {
  private readonly configured = new Set<string>();

  constructor(
    private readonly setup: (session: Session, partition: string) => void,
    private readonly cleanup: (session: Session) => void
  ) {}

  ensure(partition: string) {
    if (this.configured.has(partition)) return;
    this.configured.add(partition);
    this.setup(session.fromPartition(partition), partition);
  }

  /** After a Space is deleted, a new Space must not reuse its setup. */
  forget(partition: string) {
    this.cleanup(session.fromPartition(partition));
    this.configured.delete(partition);
  }
}
