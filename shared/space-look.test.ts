import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blockField, contrast, HAVRIL_GLYPH, spaceColors, spaceGlyphs } from './space-look';
import { defaultTheme } from './space-theme';

test('keeps text and accents readable for any theme', () => {
  const channels = ['00', '55', 'aa', 'ff'];
  for (const r of channels) for (const g of channels) for (const b of channels) for (const intensity of [0, 25, 50, 75, 100]) for (const tone of ['light', 'dark'] as const) {
    const theme = { ...defaultTheme(`#${r}${g}${b}`), intensity };
    const colors = spaceColors(theme, tone);
    const label = `#${r}${g}${b} at ${intensity}% ${tone}`;
    for (const surface of [colors.frame, colors.raised, colors.field]) {
      assert.ok(contrast(colors.ink, surface) >= 7, `ink on ${surface}, ${label}`);
      assert.ok(contrast(colors.muted, surface) >= 4.5, `muted on ${surface}, ${label}`);
    }
    // One step of rounding to 8-bit channels can land just under the target.
    assert.ok(contrast(colors.accent, colors.frame) >= 2.95, `accent, ${label}`);
    assert.ok(contrast(colors['on-accent'], colors.accent) >= 4.5, `text on accent, ${label}`);
  }
});

test('gives each space a stable, distinct mark', () => {
  const ids = Array.from({ length: 16 }, (_, i) => `space-${i}`);
  const marks = spaceGlyphs(ids);
  const drawn = [...marks.values()].map(mark => JSON.stringify(mark));
  assert.equal(new Set(drawn).size, ids.length);
  assert.ok(!drawn.includes(JSON.stringify(HAVRIL_GLYPH)));
  assert.deepEqual(spaceGlyphs([...ids, 'later']).get('space-3'), marks.get('space-3'));
  assert.equal(spaceGlyphs(Array.from({ length: 60 }, (_, i) => String(i))).size, 60);
});

test('draws a repeatable block field that leaves the middle clear', () => {
  const field = blockField('space', 135);
  assert.deepEqual(field, blockField('space', 135));
  assert.notDeepEqual(field, blockField('other', 135));
  assert.ok(field.accent && field.second);
  for (const angle of [0, 45, 90, 135, 360]) {
    const { accent, second } = blockField('space', angle);
    assert.ok(!/M1[56] (9|10)h/.test(accent + second));
  }
});
