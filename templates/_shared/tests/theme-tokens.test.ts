import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const css = fs.readFileSync(path.resolve(import.meta.dirname, '../src/styles/tokens.css'), 'utf8');

function hexToken(name: string): string | null {
  return new RegExp(`--${name}:\\s*(#[0-9a-f]{6})\\b`, 'i').exec(css)?.[1] ?? null;
}

function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = Number.parseInt(hex.slice(1 + 2 * i, 3 + 2 * i), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(1) + 0.0722 * channel(2);
}

test('text on the accent colour meets WCAG AA (4.5:1)', (t) => {
  const accent = hexToken('accent');
  const onAccent = hexToken('on-accent');
  if (!accent || !onAccent) {
    t.skip('--accent / --on-accent are not plain #rrggbb values; check their contrast by hand');
    return;
  }
  const [hi, lo] = [luminance(accent), luminance(onAccent)].sort((a, b) => b - a) as [number, number];
  const ratio = (hi + 0.05) / (lo + 0.05);
  assert.ok(ratio >= 4.5, `--on-accent on --accent is ${ratio.toFixed(2)}:1, below 4.5:1`);
});

test('both themes are defined and the light theme overrides every base colour', () => {
  const block = (selector: string) => {
    const start = css.indexOf(`${selector} {`);
    assert.ok(start >= 0, `${selector} block missing`);
    return css.slice(start, css.indexOf('}', start));
  };
  const light = block("[data-theme='light']");
  for (const token of ['--bg', '--panel', '--raised', '--line', '--line-strong', '--fg', '--fg-2', '--fg-3', '--up', '--down', '--skeleton']) {
    assert.match(light, new RegExp(`${token}:`), `light theme does not set ${token}`);
  }
});
