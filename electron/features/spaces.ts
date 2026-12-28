import { dialog, Menu, session } from 'electron';
import type { SpaceTheme } from '../../shared/space-theme';
import type { Appearance } from '../browser/appearance';
import { NEW_TAB_URL } from '../browser/new-tab-page';
import { spacePartition, type SpaceSessions } from '../browser/sessions';
import type { Shell } from '../browser/shell';
import type { TabManager } from '../browser/tabs';
import type { BrowserDatabase } from '../db/database';
import type { PermissionPrompts } from './permissions';

const NEW_SPACE_COLORS = ['#9b8afb', '#ef8d75', '#57bba7', '#e4b95e', '#70a6e8'];

/** Creating, switching, theming and deleting Spaces. */
export class Spaces {
  constructor(
    private readonly db: BrowserDatabase,
    private readonly shell: Shell,
    private readonly tabs: TabManager,
    private readonly sessions: SpaceSessions,
    private readonly permissions: PermissionPrompts,
    private readonly appearance: Appearance,
    private readonly publish: () => void
  ) {}

  /** Shows the Space's most recent tab, or a new one. */
  select(id: string) {
    if (id === this.tabs.activeSpaceId || !this.db.listSpaces().some((space) => space.id === id)) return;
    const tab = this.db.listTabs().filter((candidate) => candidate.spaceId === id).sort((a, b) => b.lastActiveAt - a.lastActiveAt)[0];
    this.tabs.show(tab?.id ?? this.db.createTab(id, NEW_TAB_URL).id);
  }

  create(name: string) {
    const space = this.db.createSpace(name.trim() || 'New Space', NEW_SPACE_COLORS[this.db.listSpaces().length % NEW_SPACE_COLORS.length]);
    this.tabs.show(this.db.createTab(space.id, NEW_TAB_URL).id);
  }

  saveTheme(id: string, theme: SpaceTheme) {
    this.db.saveSpaceTheme(id, theme);
    if (this.tabs.activeSpaceId === id) this.appearance.apply();
    this.publish();
  }

  showActions(id: string) {
    const { window } = this.shell;
    const space = this.db.listSpaces().find((candidate) => candidate.id === id);
    if (!space) return;
    Menu.buildFromTemplate([{ label: 'Edit Space Theme…', click: () => {
      this.select(id);
      window.webContents.send('browser:edit-space-theme', space);
    } }, { label: 'Import from Arc…', click: () => window.webContents.send('browser:palette-command', 'import') },
    { type: 'separator' }, { label: 'Delete Space…', click: () => {
      void this.confirmDelete(id).catch((error) => {
        dialog.showErrorBox('Space deletion', this.db.pendingSpaceCleanup().includes(id)
          ? 'The space was deleted. Havril will retry clearing its site data at next launch.'
          : String(error));
      });
    } }]).popup({ window });
  }

  /** Site data of Spaces deleted while Havril could not clear it. */
  clearPendingData() {
    for (const id of this.db.pendingSpaceCleanup()) {
      void this.clearDeletedData(id).catch((error) => console.error('Space data cleanup failed', error));
    }
  }

  private async confirmDelete(id: string) {
    const { window } = this.shell;
    const spaces = this.db.listSpaces();
    const space = spaces.find((candidate) => candidate.id === id);
    if (!space || window.isDestroyed()) return;
    const detail = 'This permanently deletes its tabs (including archived tabs), folders, cookies, and site data.';
    const choice = dialog.showMessageBoxSync(window, {
      type: 'warning', message: `Delete “${space.name}”?`,
      detail: spaces.length === 1 ? `${detail} A new Personal space will open.` : detail,
      buttons: ['Cancel', 'Delete Space'], defaultId: 0, cancelId: 0, noLink: true
    });
    if (choice !== 1) return;

    const partition = spacePartition(id);
    const spaceSession = session.fromPartition(partition);
    const nextTabId = this.db.deleteSpace(id, NEW_TAB_URL);
    this.permissions.denyFrom(partition);
    this.tabs.closeSpace(spaceSession, Boolean(nextTabId));
    this.sessions.forget(partition);
    if (nextTabId) this.tabs.show(nextTabId);
    else this.publish();
    await this.clearDeletedData(id);
  }

  private async clearDeletedData(id: string) {
    this.permissions.savedMedia.clear(spacePartition(id));
    await session.fromPartition(spacePartition(id)).clearData();
    this.db.finishSpaceCleanup(id);
  }
}
