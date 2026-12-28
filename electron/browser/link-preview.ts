import type { HandlerDetails, WebContentsView } from 'electron';
import { PREVIEW_RADIUS, previewBounds, type PreviewData } from '../../shared/link-preview';
import type { PermissionRequest } from '../../shared/types';
import type { Appearance } from './appearance';
import type { Shell } from './shell';

/** A link and a scripted popup can have identical window-open details. Only match the just-clicked link. */
export class LinkClick {
  private click?: { url: string; time: number };

  remember(url: unknown) {
    this.click = typeof url === 'string' && /^https?:\/\//i.test(url) ? { url, time: performance.now() } : undefined;
  }

  matches({ url, disposition, postBody }: HandlerDetails) {
    const click = this.click;
    this.click = undefined;
    return !!click && click.url === url && performance.now() - click.time < 1000
      && disposition === 'foreground-tab' && !postBody;
  }
}

interface Preview {
  id: string;
  url: string;
  spaceId: string;
  view: WebContentsView;
  favicon?: string;
}

/** Reuse the new-tab overlay for trusted controls. The destination itself is a sandboxed page above it. */
export class LinkPreview {
  current?: Preview;

  constructor(
    private readonly shell: Shell,
    private readonly appearance: Appearance,
    private readonly permissionRequest: () => PermissionRequest | undefined
  ) {}

  show(preview: Preview) {
    this.current = preview;
    const { window, palette } = this.shell;
    this.relayout();
    this.sendData();
    window.contentView.addChildView(palette);
    window.contentView.addChildView(preview.view);
    preview.view.webContents.focus();
  }

  relayout() {
    if (!this.current) return;
    const [width, height] = this.shell.window.getContentSize();
    this.shell.palette.setBounds({ x: 0, y: 0, width, height });
    this.current.view.setBounds(previewBounds(width, height));
    this.current.view.setBorderRadius(PREVIEW_RADIUS);
  }

  sendData() {
    const page = this.current?.view.webContents;
    if (!page || page.isDestroyed()) return;
    const data: PreviewData = {
      loading: page.isLoadingMainFrame(),
      canGoBack: page.navigationHistory.canGoBack(),
      permissionRequest: this.permissionRequest(),
      theme: this.appearance.theme()
    };
    this.shell.palette.webContents.send('browser:preview', data);
  }

  /** Detach without destroying the live page. It can become a tab with its history and form state intact. */
  take() {
    const preview = this.current;
    this.current = undefined;
    const { window, palette } = this.shell;
    if (preview && !window.isDestroyed()) {
      window.contentView.removeChildView(preview.view);
      window.contentView.removeChildView(palette);
      palette.webContents.send('browser:preview', null);
    }
    return preview;
  }
}
