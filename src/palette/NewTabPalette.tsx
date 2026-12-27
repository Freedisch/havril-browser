import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { resolveAddress } from '@shared/navigation';
import { recentTabs, type PaletteCommand, type PaletteData } from '@shared/tab-palette';
import { spaceVariables } from '@shared/space-look';
import { Favicon } from '../components/Favicon';
import { Icon, type IconName } from '../components/icons';
import './new-tab-palette.css';

const commands: { id: PaletteCommand; title: string; icon: IconName }[] = [
  { id: 'folder', title: 'New Folder', icon: 'folderPlus' },
  { id: 'space', title: 'New Space', icon: 'space' },
  { id: 'history', title: 'History', icon: 'clock' },
  { id: 'downloads', title: 'Downloads', icon: 'download' },
  { id: 'archive', title: 'Archived Tabs', icon: 'archive' },
  { id: 'passwords', title: 'Passwords', icon: 'key' },
  { id: 'settings', title: 'Settings', icon: 'gear' },
  { id: 'import', title: 'Import from Arc', icon: 'import' },
  { id: 'devtools', title: 'Developer Tools', icon: 'code' }
];

type Row = {
  title: string;
  detail?: string;
  icon: IconName;
  favicon?: string;
} & ({ kind: 'open'; input: string } | { kind: 'switch'; id: string; url: string } | { kind: 'command'; id: PaletteCommand });

function siteLabel(url: string) {
  const { host, pathname } = new URL(url);
  return host.replace(/^www\./, '') + (pathname === '/' ? '' : pathname);
}

function results(data: PaletteData, query: string) {
  const text = query.trim();
  const suggestion = data.tabs.find(tab => tab.favorite) ?? data.tabs[0];
  const input = text || (suggestion ? new URL(suggestion.url).origin : 'https://www.google.com');
  const search = !resolveAddress(input);
  const target: Row = {
    kind: 'open', input, title: text || siteLabel(input), icon: search ? 'search' : 'globe',
    favicon: text ? undefined : suggestion?.favicon, detail: search ? 'Google Search' : undefined
  };
  const tabs: Row[] = recentTabs(data, text).map(tab => ({
    kind: 'switch', id: tab.id, url: tab.url, title: tab.title || siteLabel(tab.url),
    detail: siteLabel(tab.url), icon: 'globe', favicon: tab.favicon
  }));
  const matches: Row[] = commands.filter(command => command.title.toLowerCase().includes(text.toLowerCase()) || command.id === text.toLowerCase())
    .map(command => ({ kind: 'command', ...command }));
  return [
    { label: 'Go To', rows: [target] },
    { label: 'Recent Tabs', rows: tabs },
    { label: 'Commands', rows: matches }
  ].filter(group => group.rows.length);
}

export function NewTabPalette() {
  const [data, setData] = useState<PaletteData | null>(null);
  useLayoutEffect(() => window.northstar.onNewTab(setData), []);
  return data && <Palette data={data} />;
}

function Palette({ data }: { data: PaletteData }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  // Keep the search field still when filtering removes rows.
  useLayoutEffect(() => {
    const element = frame.current!;
    element.style.height = element.offsetHeight + 'px';
  }, []);
  const groups = results(data, query);
  const rows = groups.flatMap(group => group.rows);
  const current = rows[selected];
  const onMac = navigator.platform.startsWith('Mac');
  const canSplit = (row: Row) => row.kind !== 'command' && (row.kind !== 'switch' || row.id !== data.activeTabId);

  function choose(row: Row, split = false, copy = false) {
    const finish = window.northstar.finishNewTab;
    if (row.kind === 'command') return finish({ kind: 'command', command: row.id });
    if (row.kind === 'switch' && !copy) return finish({ kind: 'switch', id: row.id, split: split && canSplit(row) });
    finish({ kind: 'open', input: row.kind === 'open' ? row.input : row.url, split });
  }

  function keyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') window.northstar.finishNewTab();
    else if (event.key === 'Enter') choose(current, event.altKey, onMac ? event.metaKey : event.ctrlKey);
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Tab') {
      const backward = event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey);
      const next = (selected + (backward ? -1 : 1) + rows.length) % rows.length;
      setSelected(next);
      list.current?.querySelector('#choice-' + next)?.scrollIntoView({ block: 'nearest' });
    } else return;
    event.preventDefault();
  }

  return <div className="palette-backdrop" data-appearance={data.theme.appearance}
    style={{ ...spaceVariables(data.theme), paddingLeft: `clamp(0px, ${data.sidebarWidth}px, 100vw - 760px)` } as CSSProperties}
    onMouseDown={event => { if (event.target === event.currentTarget || event.target === frame.current) window.northstar.finishNewTab(); }}>
    <div ref={frame} className="palette-frame">
    <section className="tab-palette" role="dialog" aria-modal="true" aria-label="New tab" onMouseDown={event => {
      if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
    }}>
      <label className="palette-search">
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <circle cx="7.5" cy="7.5" r="5.4" />
          <path d="M11.5 11.5 16 16" strokeLinecap="round" />
        </svg>
        <input autoFocus role="combobox" aria-label="Search or enter address" aria-expanded="true" aria-controls="palette-results"
          aria-activedescendant={'choice-' + selected} aria-autocomplete="list" placeholder="Search or enter address..."
          spellCheck={false} autoComplete="off" value={query} onKeyDown={keyDown}
          onChange={event => { setQuery(event.target.value); setSelected(0); list.current?.scrollTo(0, 0); }} />
      </label>
      <div className="palette-results" id="palette-results" role="listbox" aria-label="Suggestions" ref={list}>
        {groups.map(group => <div key={group.label} role="group" aria-label={group.label}>
          <div className="palette-heading">{group.label}</div>
          {group.rows.map(row => {
            const index = rows.indexOf(row);
            const active = selected === index;
            return <div key={row.kind === 'open' ? row.input : row.id} role="option" id={'choice-' + index}
              aria-selected={active} className="palette-option" onMouseMove={event => { if (event.movementX || event.movementY) setSelected(index); }}
              onClick={event => choose(row, event.altKey, onMac ? event.metaKey : event.ctrlKey)}>
              <Favicon src={row.favicon} fallback={row.icon} />
              <span className="palette-title">{row.title}</span>
              {row.detail && <span className="palette-detail">{row.detail}</span>}
              {(active || row.kind === 'switch') && <span className="palette-action">
                {row.kind === 'switch' ? 'Switch to Tab' : 'Open'}
                <Icon name={active ? 'enter' : 'right'} />
              </span>}
            </div>;
          })}
        </div>)}
      </div>
      <footer>
        <span><Icon name="enter" /> {current.kind === 'switch' ? 'Switch to Tab' : 'Open'}</span>
        {canSplit(current) && <span>{onMac ? '⌥' : 'Alt'} ↵ &nbsp;Split</span>}
        {current.kind === 'switch' && <span>{onMac ? '⌘' : 'Ctrl'} ↵ &nbsp;New Tab</span>}
        <button onClick={() => window.northstar.finishNewTab()} tabIndex={-1}><kbd>esc</kbd> Close</button>
      </footer>
    </section>
    </div>
  </div>;
}
