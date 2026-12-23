import { FormEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { PAGE_RADIUS, SIDEBAR_WIDTH } from '../electron/layout';
import type { SidebarRequest } from '../electron/sidebar-peek';
import { spaceVariables } from '../electron/space-look';
import { defaultTheme, type SpaceTheme } from '../electron/space-theme';
import { BlockField, Loader } from './Blocks';
import { Icon } from './icons';
import { Sidebar, useGlyphs, useSidebarUi } from './Sidebar';
import { SpaceThemeEditor } from './SpaceThemeEditor';
import type { BrowserState } from './types';

export const initialState: BrowserState = { spaces: [], tabs: [], archivedTabs: [], folders: [], history: [], downloads: [], activeSpaceId: '', canGoBack: false, canGoForward: false, loading: false, zoomFactor: 1, miniPlayerEnabled: true };

interface NameRequest {
  title: string;
  initialName?: string;
  submit(name: string): Promise<void>;
}

function NameDialog({ request, onClose }: { request: NameRequest; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [name, setName] = useState(request.initialName ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useLayoutEffect(() => {
    dialog.current?.showModal();
    input.current?.select();
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || !name.trim()) return;
    setSaving(true);
    try {
      await request.submit(name.trim());
      onClose();
    } catch {
      setError('Couldn’t save the name. Try again.');
      setSaving(false);
    }
  };

  return <dialog ref={dialog} className="name-dialog" aria-labelledby="name-title"
    onCancel={(event) => { event.preventDefault(); if (!saving) onClose(); }}>
    <form onSubmit={submit}>
      <label id="name-title" htmlFor="item-name">{request.title}</label>
      <input id="item-name" ref={input} value={name} onChange={(event) => setName(event.target.value)} />
      {error && <span role="alert">{error}</span>}
      <div>
        <button type="button" disabled={saving} onClick={onClose}>Cancel</button>
        <button type="submit" disabled={saving || !name.trim()}>{request.initialName ? 'Save' : 'Create'}</button>
      </div>
    </form>
  </dialog>;
}

export function App() {
  const [state, setState] = useState(initialState);
  const [nameRequest, setNameRequest] = useState<NameRequest | null>(null);
  const [themeEdit, setThemeEdit] = useState<{ id: string; draft: SpaceTheme } | null>(null);
  const [commandOpen, setCommandOpen] = useState(false);
  const [command, setCommand] = useState('');
  const [notice, setNotice] = useState('');
  const [ui, updateUi] = useSidebarUi();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState('');
  const commandRef = useRef<HTMLInputElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const currentSpace = state.spaces.find((space) => space.id === state.activeSpaceId);
  const editingSpace = themeEdit && state.spaces.find(space => space.id === themeEdit.id);
  const theme = editingSpace && themeEdit.id === currentSpace?.id
    ? themeEdit.draft : currentSpace?.theme ?? defaultTheme(currentSpace?.color ?? '#9b8afb');
  const themeStyle = useMemo(() => ({
    ...spaceVariables(theme),
    '--sidebar-zoom': state.zoomFactor,
    '--sidebar-base': `${SIDEBAR_WIDTH}px`,
    '--page-radius': `${PAGE_RADIUS}px`
  }) as React.CSSProperties, [theme.color, theme.blend, theme.intensity, state.zoomFactor]);
  const glyphs = useGlyphs(state.spaces);
  const activeTab = state.tabs.find((tab) => tab.id === (state.focusedTabId ?? state.activeTabId));
  const address = activeTab?.url.startsWith('data:') ? '' : activeTab?.url ?? '';
  const spaceTabs = useMemo(() => state.tabs.filter((tab) => tab.spaceId === state.activeSpaceId), [state]);
  const downloading = state.downloads.some((download) => download.state === 'progressing');
  const splitCandidate = spaceTabs.find((tab) => tab.id !== state.activeTabId);

  useEffect(() => {
    window.northstar.getState().then(setState);
    return window.northstar.onState(setState);
  }, []);
  useEffect(() => { window.northstar.setSidebarCollapsed(!sidebarOpen); }, [sidebarOpen]);
  const permissionId = state.permissionRequest?.id;
  useEffect(() => {
    if (permissionId) setSidebarOpen(true);
  }, [permissionId]);
  useEffect(() => window.northstar.onEditSpaceTheme(space => {
    setCommandOpen(false);
    setNameRequest(null);
    setThemeEdit({ id: space.id, draft: space.theme ?? defaultTheme(space.color) });
  }), []);
  const handleRequest = (request: SidebarRequest) => {
    if (request.kind === 'new-space') {
      setNameRequest({ title: 'New space', submit: name => window.northstar.createSpace(name) });
    } else if (request.kind === 'rename-folder') {
      const { id, name } = request.folder;
      setNameRequest({ title: 'Rename folder', initialName: name, submit: next => window.northstar.renameFolder(id, next) });
    } else {
      const { parent } = request;
      setNameRequest({ title: parent ? `New folder inside “${parent.name}”` : 'New folder', submit: async name => {
        await window.northstar.createFolder(name, parent?.id);
        updateUi(parent ? { openFolders: { [parent.id]: true } } : { pinnedOpen: true });
      } });
    }
  };
  useEffect(() => window.northstar.onSidebarRequest(handleRequest), []);
  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(''), 5000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  useEffect(() => window.northstar.onPaletteCommand(command => {
    if (command === 'import') { void importArc(); return; }
    setSidebarOpen(true);
    if (command === 'folder' || command === 'space') {
      updateUi({ mode: 'tabs' });
      handleRequest({ kind: command === 'folder' ? 'new-folder' : 'new-space' });
    } else updateUi({ mode: command });
  }), []);
  useEffect(() => window.northstar.onFocusCommandBar((address) => {
    setThemeEdit(null);
    setNameRequest(null);
    setCommand(address); setCommandOpen(true);
    requestAnimationFrame(() => commandRef.current?.select());
  }), []);
  useEffect(() => window.northstar.onFocusFind(() => {
    setThemeEdit(null);
    setNameRequest(null);
    setCommandOpen(false);
    setFindOpen(true);
    requestAnimationFrame(() => findRef.current?.select());
  }), []);
  useEffect(() => {
    window.northstar.setOverlayOpen(Boolean(nameRequest) || Boolean(editingSpace));
  }, [nameRequest, !!editingSpace]);
  useEffect(() => { setCommandOpen(false); }, [activeTab?.id]);
  useLayoutEffect(() => {
    const element = contentRef.current;
    if (!element) return;
    const update = () => {
      const box = element.getBoundingClientRect();
      window.northstar.setContentBounds({ x: box.left, y: box.top, width: box.width, height: box.height });
    };
    const observer = new ResizeObserver(update); observer.observe(element); update();
    return () => observer.disconnect();
  }, []);

  const submitCommand = (event: FormEvent) => {
    event.preventDefault();
    if (command.trim()) void window.northstar.navigate(command);
    setCommandOpen(false);
  };

  const closeFind = () => {
    setFindOpen(false);
    setFindText('');
    void window.northstar.stopFind();
  };

  const importArc = async () => {
    try {
      const result = await window.northstar.importArc();
      if (!result.canceled) {
        setNotice(`Imported ${result.folders} folders and ${result.tabs} tabs across ${result.spaces} spaces`);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Arc import failed');
    }
  };

  const toggleMiniPlayer = async () => {
    const enabled = await window.northstar.toggleMiniPlayer();
    setNotice(`Automatic mini-player ${enabled ? 'enabled' : 'disabled'}`);
  };

  return <main className="app-shell" data-appearance={theme.appearance} style={themeStyle}>
    <Sidebar state={state} ui={ui} hidden={!sidebarOpen} updateUi={updateUi} onRequest={handleRequest} />
    <section className={`browser-area ${findOpen ? 'finding' : ''}`}>
      <header className="toolbar">
        <button className="icon-button" title={sidebarOpen ? 'Hide sidebar' : 'Show sidebar'} aria-expanded={sidebarOpen} aria-controls="browser-sidebar" onClick={() => setSidebarOpen(open => !open)}>
          <Icon name={sidebarOpen ? 'sidebar' : 'sidebarClosed'} size={18} />
        </button>
        <button className="icon-button" title="Back" disabled={!state.canGoBack} onClick={() => window.northstar.goBack()}><Icon name="left" size={18} /></button>
        <button className="icon-button" title="Forward" disabled={!state.canGoForward} onClick={() => window.northstar.goForward()}><Icon name="right" size={18} /></button>
        <button className="icon-button" title="Reload" onClick={() => window.northstar.reload()}>{state.loading ? <Loader /> : <Icon name="reload" size={18} />}</button>
        {commandOpen ? <form className="location-pill command-bar" onSubmit={submitCommand}>
          <Icon name="search" />
          <input ref={commandRef} autoFocus aria-label="Address or search" placeholder="Search or enter an address" spellCheck={false} autoComplete="off"
            value={command} onChange={event => setCommand(event.target.value)} onBlur={() => setCommandOpen(false)}
            onKeyDown={event => { if (event.key === 'Escape') { setCommandOpen(false); window.northstar.focusPage(); } }} />
        </form> : <button className="location-pill" title="Edit address" onClick={() => {
          setCommand(address); setCommandOpen(true); requestAnimationFrame(() => commandRef.current?.select());
        }}>
          <Icon name={address ? 'globe' : 'search'} /><span>{address || 'Search or enter an address'}</span><kbd>⌘L</kbd>
        </button>}
        {!sidebarOpen && <button className="icon-button" title="New tab" onClick={() => window.northstar.createTab()}><Icon name="plus" size={18} /></button>}
        {!sidebarOpen && downloading && <button className="icon-button busy" title="Downloads" onClick={() => { updateUi({ mode: 'downloads' }); setSidebarOpen(true); }}><Icon name="download" size={18} /></button>}
        {state.zoomFactor !== 1 && <div className="zoom-controls">
          <button disabled={state.zoomFactor <= 0.5} title="Zoom out" onClick={() => window.northstar.setZoom('out')}><Icon name="minus" /></button>
          <button title="Reset zoom for all pages and the sidebar" onClick={() => window.northstar.setZoom('reset')}>{Math.round(state.zoomFactor * 100)}%</button>
          <button disabled={state.zoomFactor >= 2} title="Zoom in" onClick={() => window.northstar.setZoom('in')}><Icon name="plus" /></button>
        </div>}
        <button className={`icon-button ${findOpen ? 'selected' : ''}`} title="Find in page" onClick={() => { setFindOpen(true); requestAnimationFrame(() => findRef.current?.select()); }}><Icon name="search" size={18} /></button>
        <button className={`icon-button ${state.splitTabId ? 'selected' : ''}`} disabled={!state.splitTabId && !splitCandidate} title={state.splitTabId ? 'Close split view' : 'Split with another tab'} onClick={() => state.splitTabId ? window.northstar.closeSplit() : splitCandidate && window.northstar.openSplit(splitCandidate.id)}><Icon name="split" size={18} /></button>
        <button className={`icon-button ${state.miniPlayerEnabled ? 'selected' : ''} ${state.miniPlayerTabId ? 'busy' : ''}`} title={`Automatic mini-player: ${state.miniPlayerEnabled ? 'On' : 'Off'}`} aria-pressed={state.miniPlayerEnabled} onClick={toggleMiniPlayer}><Icon name="miniPlayer" size={18} /></button>
        {notice && <div className="toast" role="status">{notice}</div>}
      </header>
      {findOpen && <form className="find-bar" onSubmit={(event) => { event.preventDefault(); void window.northstar.findInPage(findText, true, true); }}>
        <Icon name="search" />
        <input ref={findRef} autoFocus value={findText} onChange={(event) => { const value = event.target.value; setFindText(value); void window.northstar.findInPage(value); }} onKeyDown={(event) => {
          if (event.key === 'Escape') closeFind();
          if (event.key === 'Enter') { event.preventDefault(); void window.northstar.findInPage(findText, true, !event.shiftKey); }
        }} placeholder="Find in page" />
        <span className="find-count">{state.findResult?.matches ? `${state.findResult.activeMatchOrdinal} of ${state.findResult.matches}` : findText ? 'No matches' : ''}</span>
        <button type="button" title="Previous match" onClick={() => window.northstar.findInPage(findText, true, false)}><Icon name="chevronUp" /></button>
        <button type="button" title="Next match" onClick={() => window.northstar.findInPage(findText, true, true)}><Icon name="chevronDown" /></button>
        <button type="button" title="Close find" onClick={closeFind}><Icon name="close" /></button>
      </form>}
      <div className="web-content" ref={contentRef}><BlockField seed={state.activeSpaceId} theme={theme} /></div>
    </section>
    {editingSpace && themeEdit && <SpaceThemeEditor key={editingSpace.id} seed={editingSpace.id} glyph={glyphs.get(editingSpace.id)} name={editingSpace.name} draft={themeEdit.draft}
      onChange={draft => setThemeEdit({ id: editingSpace.id, draft })}
      onSave={() => window.northstar.saveSpaceTheme(editingSpace.id, themeEdit.draft)}
      onClose={() => setThemeEdit(null)} />}
    {nameRequest && <NameDialog request={nameRequest} onClose={() => setNameRequest(null)} />}
  </main>;
}
