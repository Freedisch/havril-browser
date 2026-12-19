import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Check, Monitor, Moon, Plus, Sun, X } from 'lucide-react';
import type { SpaceTheme } from '../electron/space-theme';

const palettes = [
  ['Lagoon', '#47b5b4', '#98b9fa'],
  ['Orchid', '#a28cf5', '#e3a8c6'],
  ['Ember', '#e78068', '#edbf79'],
  ['Forest', '#6bac86', '#95bda5'],
  ['Tide', '#729ddd', '#75c6d6'],
  ['Slate', '#8996aa', '#b9c9d6']
] as const;

interface Props {
  name: string;
  draft: SpaceTheme;
  onChange(theme: SpaceTheme): void;
  onSave(): Promise<void>;
  onClose(): void;
}

export function SpaceThemeEditor({ name, draft, onChange, onSave, onClose }: Props) {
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
          <button type="button" className="icon-button" aria-label="Cancel theme changes" onClick={onClose}><X size={17} /></button>
        </header>
        <div className="theme-sample" title="Drag to change the gradient direction"
          onPointerDown={event => { event.currentTarget.setPointerCapture(event.pointerId); aimGradient(event); }}
          onPointerMove={event => { if (event.currentTarget.hasPointerCapture(event.pointerId)) aimGradient(event); }}>
          <div className="theme-axis" aria-hidden="true" style={{ transform: `rotate(${draft.angle - 90}deg)` }}><i /><i /></div>
        </div>
        <div className="theme-presets" role="group" aria-label="Color palettes">
          {palettes.map(([label, color, blend]) => <button key={label} type="button" title={label} aria-label={label}
            aria-pressed={draft.color === color && draft.blend === blend} style={{ background: `linear-gradient(125deg, ${color} 45%, ${blend})` }}
            onClick={() => onChange({ ...draft, color, blend })}>
            {draft.color === color && draft.blend === blend && <Check size={16} />}
          </button>)}
        </div>
        <div className="theme-colors">
          <label><input type="color" value={draft.color} aria-label="Primary color" onChange={event => onChange({ ...draft, color: event.target.value })} />Primary</label>
          {draft.blend ? <div><label><input type="color" value={draft.blend} aria-label="Blend color" onChange={event => onChange({ ...draft, blend: event.target.value })} />Blend</label>
            <button type="button" aria-label="Remove blend color" onClick={() => onChange({ ...draft, blend: null })}><X size={13} /></button></div>
            : <button type="button" onClick={() => onChange({ ...draft, blend: '#a5deda' })}><Plus size={14} />Add blend</button>}
        </div>
        <label className="theme-range">Tint strength <output>{draft.intensity}%</output>
          <input type="range" min="0" max="100" value={draft.intensity} onChange={event => onChange({ ...draft, intensity: event.target.valueAsNumber })} />
        </label>
        <label className="theme-range">Direction <output>{draft.angle}°</output>
          <input type="range" min="0" max="360" value={draft.angle} onChange={event => onChange({ ...draft, angle: event.target.valueAsNumber })} />
        </label>
        <div className="theme-modes" role="group" aria-label="Appearance">
          {([['system', Monitor, 'System'], ['light', Sun, 'Light'], ['dark', Moon, 'Dark']] as const).map(([mode, Icon, label]) =>
            <button key={mode} type="button" aria-pressed={draft.appearance === mode} onClick={() => onChange({ ...draft, appearance: mode })}><Icon size={14} />{label}</button>)}
        </div>
        {error && <span role="alert">{error}</span>}
        <footer><button type="button" onClick={onClose}>Cancel</button><button type="submit">Save theme</button></footer>
      </fieldset>
    </form>
  </dialog>;
}
