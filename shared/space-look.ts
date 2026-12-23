import type { SpaceTheme } from './space-theme';

// Everything Havril draws from a Space's theme: its colors, its glyph and its block field. Pure, so it can be tested.

type RGB = [number, number, number];

const WHITE: RGB = [255, 255, 255];
const BLACK: RGB = [0, 0, 0];
const TONES = {
  light: { base: [243, 243, 245] as RGB, ink: [17, 17, 20] as RGB, strength: .62, away: BLACK },
  dark: { base: [20, 20, 23] as RGB, ink: [246, 246, 248] as RGB, strength: .72, away: WHITE }
};
// How deep a dark frame must be, and how pale a light one, so text reads on any color.
const DARK_CEILING = .055;
const LIGHT_FLOOR = .46;

const parse = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16)) as RGB;
const toHex = (color: RGB) => '#' + color.map(value => Math.round(value).toString(16).padStart(2, '0')).join('');
const mix = (from: RGB, to: RGB, amount: number) => from.map((value, i) => value + (to[i] - value) * amount) as RGB;

function luminance(color: RGB) {
  const [r, g, b] = color.map(value => {
    const channel = value / 255;
    return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
  });
  return .2126 * r + .7152 * g + .0722 * b;
}

function contrastOf(a: RGB, b: RGB) {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + .05) / (low + .05);
}

export const contrast = (a: string, b: string) => contrastOf(parse(a), parse(b));

/** Moves a color toward another in small steps until it passes. */
function until(color: RGB, toward: RGB, passes: (color: RGB) => boolean) {
  for (let step = 0; step < 60 && !passes(color); step += 1) color = mix(color, toward, .05);
  return color;
}

export function spaceColors(theme: SpaceTheme, tone: 'light' | 'dark') {
  const { base, ink, strength, away } = TONES[tone];
  const color = parse(theme.color);
  // Middling strengths stay close to black and white; the top of the range is a colored window.
  const tinted = mix(base, color, (theme.intensity / 100) ** 1.7 * strength);
  const frame = tone === 'dark'
    ? until(tinted, BLACK, value => luminance(value) <= DARK_CEILING)
    : until(tinted, WHITE, value => luminance(value) >= LIGHT_FLOOR);
  const visible = (value: RGB) => until(value, away, candidate => contrastOf(candidate, frame) >= 3);
  const accent = visible(color);
  return {
    frame: toHex(frame),
    raised: toHex(mix(frame, base, .72)),
    field: toHex(mix(frame, tone === 'dark' ? BLACK : WHITE, tone === 'dark' ? .3 : .42)),
    ink: toHex(ink),
    muted: toHex(until(mix(frame, ink, .62), ink, value => contrastOf(value, frame) >= 4.6)),
    accent: toHex(accent),
    'on-accent': contrastOf(accent, BLACK) >= contrastOf(accent, WHITE) ? '#000000' : '#ffffff'
  };
}

/** CSS variables that follow `color-scheme`, so one set covers both appearances. */
export function spaceVariables(theme: SpaceTheme) {
  const light = spaceColors(theme, 'light');
  const dark = spaceColors(theme, 'dark');
  return Object.fromEntries(Object.keys(light).map(name => {
    const key = name as keyof typeof light;
    return [`--${key}`, `light-dark(${light[key]}, ${dark[key]})`];
  }));
}

function hash(text: string) {
  let value = 2166136261;
  for (let i = 0; i < text.length; i += 1) value = Math.imul(value ^ text.charCodeAt(i), 16777619);
  value ^= value >>> 15;
  value = Math.imul(value, 2246822519);
  return (value ^ value >>> 13) >>> 0;
}

/** Three rows of a mirrored 3 × 3 mark: whether the outer columns and the middle column are filled. */
export type Glyph = readonly { sides: boolean; middle: boolean }[];

const glyph = (sides: number, middle: number): Glyph => [4, 2, 1].map(bit => ({ sides: Boolean(sides & bit), middle: Boolean(middle & bit) }));
export const HAVRIL_GLYPH = glyph(0b101, 0b010);
// Relatives of the Havril mark with no empty row. Left out: the mark itself, a plain H, a full block, a cross, and anything
// that is only a middle block on a wider base, which reads as a rude gesture.
const SPACE_GLYPHS: Glyph[] = [];
for (const sides of [0b010, 0b100, 0b101, 0b110, 0b111]) for (let middle = 0; middle < 8; middle += 1) {
  const skip = ((sides === 0b101 || sides === 0b111) && middle === 0b010) || (middle === 0b111 && (sides === 0b111 || sides === 0b010));
  if ((sides | middle) === 7 && !skip) SPACE_GLYPHS.push(glyph(sides, middle));
}

/** Gives each Space a stable mark, unique until every mark is taken. */
export function spaceGlyphs(ids: readonly string[]) {
  const taken = new Set<number>();
  return new Map(ids.map(id => {
    let index = hash(id) % SPACE_GLYPHS.length;
    if (taken.size < SPACE_GLYPHS.length) while (taken.has(index)) index = (index + 1) % SPACE_GLYPHS.length;
    taken.add(index);
    return [id, SPACE_GLYPHS[index]] as const;
  }));
}

export const FIELD = { columns: 32, rows: 20 };

/**
 * The theme's two colors as blocks gathering at either end of its direction, as SVG paths on a FIELD grid.
 * The middle stays clear for the start page.
 */
export function blockField(seed: string, angle: number) {
  const radians = angle * Math.PI / 180;
  const [dx, dy] = [Math.sin(radians), -Math.cos(radians)];
  const reach = Math.abs(dx) * FIELD.columns / 2 + Math.abs(dy) * FIELD.rows / 2;
  const paths = { accent: '', second: '' };
  for (let row = 0; row < FIELD.rows; row += 1) for (let column = 0; column < FIELD.columns; column += 1) {
    const x = column + .5 - FIELD.columns / 2;
    const y = row + .5 - FIELD.rows / 2;
    const along = (x * dx + y * dy) / reach;
    const density = (Math.abs(along) - .4) / .5;
    // Favoring alternate cells makes blocks meet at their corners, as they do in the mark.
    const chance = density * ((row + column) % 2 ? .45 : 1.35);
    if (hash(`${seed}/${row}/${column}`) / 2 ** 32 < chance) paths[along < 0 ? 'accent' : 'second'] += `M${column} ${row}h1v1h-1z`;
  }
  return paths;
}
