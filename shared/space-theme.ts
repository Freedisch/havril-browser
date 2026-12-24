export interface SpaceTheme {
  color: string;
  blend: string | null;
  intensity: number;
  angle: number;
  appearance: 'system' | 'light' | 'dark';
}

export function defaultTheme(color: string): SpaceTheme {
  return { color, blend: '#63cecd', intensity: 52, angle: 135, appearance: 'system' };
}

export function isSpaceTheme(value: unknown): value is SpaceTheme {
  if (!value || typeof value !== 'object') return false;
  const theme = value as Partial<SpaceTheme>;
  const isColor = (color: unknown) => typeof color === 'string' && /^#[0-9a-f]{6}$/i.test(color);
  const inRange = (n: unknown, max: number) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= max;
  return isColor(theme.color) && (theme.blend === null || isColor(theme.blend)) &&
    inRange(theme.intensity, 100) && inRange(theme.angle, 360) &&
    (theme.appearance === 'system' || theme.appearance === 'light' || theme.appearance === 'dark');
}
