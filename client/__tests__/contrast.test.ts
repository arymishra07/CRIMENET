import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

/** Reads the colours the app really uses, so a token cannot drift below WCAG AA unnoticed. */
const css = readFileSync('app/globals.css', 'utf8');

function tokens(selector: ':root' | '.dark'): Record<string, string> {
  const block = css.match(new RegExp(`\\n${selector.replace('.', '\\.')} \\{([^}]*)\\}`))?.[1] ?? '';
  return Object.fromEntries([...block.matchAll(/--([a-z-]+):\s*(#[0-9A-Fa-f]{6})\b/g)].map((m) => [m[1]!, m[2]!]));
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light! + 0.05) / (dark! + 0.05);
}

const TEXT = ['foreground', 'muted-foreground', 'primary', 'attention', 'threat', 'verified', 'destructive'];
const SURFACES = ['background', 'card', 'muted'];
const PAIRS = [
  ['primary-foreground', 'primary'],
  ['destructive-foreground', 'destructive'],
  ['sidebar-foreground', 'sidebar-background'],
  ['sidebar-accent-foreground', 'sidebar-accent'],
  ['sidebar-primary-foreground', 'sidebar-primary'],
  ['canvas-foreground', 'canvas'],
];

describe.each([
  ['light', tokens(':root')],
  ['dark', { ...tokens(':root'), ...tokens('.dark') }],
])('%s theme contrast', (_name, theme) => {
  test.each(TEXT.flatMap((text) => SURFACES.map((surface) => [text, surface])))('%s on %s is at least 4.5:1', (text, surface) => {
    expect(contrast(theme[text]!, theme[surface]!)).toBeGreaterThanOrEqual(4.5);
  });
  test.each(PAIRS)('%s on %s is at least 4.5:1', (text, surface) => {
    expect(contrast(theme[text]!, theme[surface]!)).toBeGreaterThanOrEqual(4.5);
  });
});
