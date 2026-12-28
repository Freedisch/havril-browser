import { useLayoutEffect, useState, type CSSProperties } from 'react';
import { TOOLBAR_BOTTOM } from '@shared/layout';
import { PREVIEW_RADIUS, previewBounds, type PreviewData } from '@shared/link-preview';
import { spaceVariables } from '@shared/space-look';
import { Icon } from '../components/icons';
import { Loader } from '../components/Blocks';
import { permissionQuestion } from '../sidebar/Panels';
import './link-preview.css';

/** Only the dimmer and the controls beside the page live here. The page has its own sandboxed native view above this one. */
export function LinkPreview() {
  const [data, setData] = useState<PreviewData | null>(null);
  const [page, setPage] = useState(() => previewBounds(innerWidth, innerHeight));
  useLayoutEffect(() => {
    const resize = () => setPage(previewBounds(innerWidth, innerHeight));
    window.addEventListener('resize', resize);
    const unsubscribe = window.northstar.onPreview(next => { resize(); setData(next); });
    return () => { unsubscribe(); window.removeEventListener('resize', resize); };
  }, []);
  if (!data) return null;
  const act = window.northstar.previewAction;
  const question = data.permissionRequest;
  return <div className="preview-backdrop" role="dialog" aria-modal="true" aria-label="Link preview"
    data-appearance={data.theme.appearance} style={spaceVariables(data.theme) as CSSProperties}
    onClick={event => { if (event.target === event.currentTarget) act('close'); }}>
    <div className="preview-shadow" style={{ left: page.x, top: page.y, width: page.width, height: page.height, borderRadius: PREVIEW_RADIUS }} />
    {/* The window's toolbar can be dragged, so nothing to click may overlap it. */}
    <nav className="preview-controls" aria-label="Preview" style={{ left: page.x + page.width, top: Math.max(page.y, TOOLBAR_BOTTOM) }}>
      <button title="Close (Esc)" aria-label="Close preview" onClick={() => act('close')}><Icon name="close" /></button>
      <button className="preview-keep" title="Open in tab (⌘Enter)" aria-label="Open in tab" onClick={() => act('keep')}><Icon name="openTab" /></button>
      {data.canGoBack && <button title="Back" aria-label="Back" onClick={() => act('back')}><Icon name="left" /></button>}
      {data.loading && <Loader />}
    </nav>
    {/* In the margin too: a page must not be able to lure a click to where "Allow once" is about to appear. */}
    {question && <div className="preview-question" role="alert" title={question.origin} style={{ left: page.x, width: page.width, height: page.y }}>
      <div>
        <Icon name="shield" /><strong><bdi dir="ltr">{question.origin}</bdi></strong>
        <span>{permissionQuestion(question)}</span>
        <button onClick={() => window.northstar.respondPermission(question.id, false)}>Deny</button>
        <button className="allow" onClick={() => window.northstar.respondPermission(question.id, true)}>{question.forPage ? 'Allow for page' : 'Allow once'}</button>
      </div>
    </div>}
  </div>;
}
