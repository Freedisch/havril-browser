import type { WebContentsView } from 'electron';
import type { ZoomDirection } from '../../shared/api';
import type { BrowserDatabase } from '../db/database';

const PREFERENCE = 'pageZoom';

/** One zoom level for every page and the sidebar, kept between launches. */
export class PageZoom {
  factor = 1;

  constructor(
    private readonly db: BrowserDatabase,
    private readonly pages: () => Iterable<WebContentsView>,
    private readonly changed: () => void
  ) {}

  restore() {
    const saved = Number(this.db.getPreference(PREFERENCE));
    this.factor = saved >= 0.5 && saved <= 2 ? saved : 1;
  }

  change(direction: ZoomDirection) {
    const change = direction === 'in' ? 0.1 : -0.1;
    this.factor = direction === 'reset' ? 1 : Math.min(2, Math.max(0.5, Math.round((this.factor + change) * 10) / 10));
    this.db.setPreference(PREFERENCE, String(this.factor));
    for (const view of this.pages()) view.webContents.setZoomFactor(this.factor);
    this.changed();
  }
}
