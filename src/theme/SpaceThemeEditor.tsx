import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import type { Glyph } from '@shared/space-look';
import type { SpaceTheme } from '@shared/space-theme';
import { BlockField, GlyphMark } from '../components/Blocks';
import { Icon } from '../components/icons';

const palettes = [
  ['Signal', '#ff4a1c', '#ffc233'],
  ['Cobalt', '#2a52ff', '#5fd0ff'],
  ['Moss', '#17875a', '#c6e03a'],
  ['Violet', '#8a4dff', '#ff7ac8'],
  ['Clay', '#b5573a', '#e8b48f'],
  ['Graphite', '#6b7079', '#b9bec8']
] as const;

interface Props {
  seed: string;
  glyph?: Glyph;
  name: string;
  draft: SpaceTheme;
  onChange(theme: SpaceTheme): void;
  onSave(): Promise<void>;
  onClose(): void;
}

export function SpaceThemeEditor({ seed, glyph, name, draft, onChange, onSave, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);

  function aimGradient(event: PointerEvent<HTMLDivElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    const x = event.clientX - rect.left - rect.width / 2;
    const y = event.clientY - rect.top - rect.height / 2;
    if (Math.hypot(x, y) > 4) onChange({ ...draft, angle: (Math.round(Math.atan2(x, -y) * 180 / Math.PI) + 360) % 360 });
  }

  return <dialog ref={dialog} className="theme-dialog" aria-labelledby="theme-title"
    onCancel={event => { event.preventDefault(); if (!saving) onClose(); }}>
    <form onSubmit={async event => {
      event.preventDefault();
      if (saving) return;
      setSaving(true);
      try { await onSave(); onClose(); }
      catch { setSaving(false); setError('Couldn’t save this theme. Try again.'); }
    }}>
      <fieldset disabled={saving}>
        <header><div><h2 id="theme-title">Space theme</h2><p>{name}</p></div>
          <button type="button" className="icon-button" aria-label="Cancel theme changes" onClick={onClose}><Icon name="close" /></button>
        </header>
        <div className="theme-sample" title="Drag to change which way the blocks gather"
          onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); aimGradient(event); }}
          onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) aimGradient(event); }}>
          <BlockField seed={seed} theme={draft} />
          <GlyphMark glyph={glyph} height={52} />
        </div>
        <div className="theme-presets" role="group" aria-label="Color palettes">
          {palettes.map(([label, color, blend]) => <button key={label} type="button" title={label} aria-label={label}
            aria-pressed={draft.color === color && draft.blend === blend} style={{ background: `linear-gradient(90deg, ${color} 62%, ${blend} 62%)` }}
            onClick={() => onChange({ ...draft, color, blend })}></button>)}
        </div>
        <div className="theme-colors">
          <label><input type="color" value={draft.color} aria-label="Primary color" onChange={event => onChange({ ...draft, color: event.target.value })} />Primary</label>
          {draft.blend ? <div><label><input type="color" value={draft.blend} aria-label="Blend color" onChange={event => onChange({ ...draft, blend: event.target.value })} />Blend</label>
            <button type="button" aria-label="Remove blend color" onClick={() => onChange({ ...draft, blend: null })}><Icon name="close" /></button></div>
            : <button type="button" onClick={() => onChange({ ...draft, blend: '#a5deda' })}><Icon name="plus" />Add blend</button>}
        </div>
        <label className="theme-range">Tint strength <output>{draft.intensity}%</output>
          <input type="range" min="0" max="100" value={draft.intensity} onChange={event => onChange({ ...draft, intensity: event.target.valueAsNumber })} />
        </label>
        <label className="theme-range">Direction <output>{draft.angle}°</output>
          <input type="range" min="0" max="360" value={draft.angle} onChange={event => onChange({ ...draft, angle: event.target.valueAsNumber })} />
        </label>
        <div className="theme-modes" role="group" aria-label="Appearance">
          {([['system', 'display', 'System'], ['light', 'sun', 'Light'], ['dark', 'moon', 'Dark']] as const).map(([mode, icon, label]) =>
            <button key={mode} type="button" aria-pressed={draft.appearance === mode} onClick={() => onChange({ ...draft, appearance: mode })}><Icon name={icon} />{label}</button>)}
        </div>
        {error && <span role="alert">{error}</span>}
        <footer><button type="button" onClick={onClose}>Cancel</button><button type="submit">Save theme</button></footer>
      </fieldset>
    </form>
  </dialog>;
}
