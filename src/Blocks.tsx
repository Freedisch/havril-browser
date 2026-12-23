import { useMemo, type CSSProperties } from 'react';
import { blockField, FIELD, HAVRIL_GLYPH, type Glyph } from '../electron/space-look';
import type { SpaceTheme } from '../electron/space-theme';

// Row heights copy the Havril mark: tall blocks above and below a square one.
const ROWS = [{ y: 0, height: 5 }, { y: 5, height: 3 }, { y: 8, height: 5 }];

export function GlyphMark({ glyph = HAVRIL_GLYPH, height = 18, className = '', style }: { glyph?: Glyph; height?: number; className?: string; style?: CSSProperties }) {
  const path = glyph.flatMap(({ sides, middle }, row) => {
    const { y, height: tall } = ROWS[row];
    const block = (x: number) => `M${x} ${y}h3v${tall}h-3z`;
    return [sides ? block(0) + block(6) : '', middle ? block(3) : ''];
  }).join('');
  return <svg className={`glyph ${className}`} style={style} width={height * 9 / 13} height={height} viewBox="0 0 9 13" fill="currentColor" aria-hidden="true"><path d={path} /></svg>;
}

/** Four corner blocks, lit in turn while a page loads. */
export function Loader() {
  return <svg className="loader" width={18} height={18} viewBox="0 0 9 9" fill="currentColor" aria-hidden="true">
    <path d="M1 1h2v2h-2z" /><path d="M6 1h2v2h-2z" /><path d="M6 6h2v2h-2z" /><path d="M1 6h2v2h-2z" />
  </svg>;
}

export function BlockField({ seed, theme }: { seed: string; theme: SpaceTheme }) {
  const { angle, color, blend } = theme;
  const field = useMemo(() => blockField(seed, angle), [seed, angle]);
  return <svg className="block-field" viewBox={`0 0 ${FIELD.columns} ${FIELD.rows}`} preserveAspectRatio="xMidYMid slice" aria-hidden="true">
    <path fill={color} d={field.accent} /><path fill={blend ?? color} d={field.second} />
  </svg>;
}
