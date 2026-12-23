import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// A colour class with no token behind it produces no style at all: dialogs turn see-through and
// quiet text looks like any other. Nothing else in the build notices.
const css = readFileSync(join(process.cwd(), 'app/globals.css'), 'utf8').replace(/\r\n/g, '\n');
const block = (start: string) => css.slice(css.indexOf(start), css.indexOf('\n}\n', css.indexOf(start)));

const NAMES = ['card', 'popover', 'muted', 'secondary', 'accent', 'destructive', 'primary'];

describe('theme colour tokens', () => {
  it('registers every surface colour the components name', () => {
    const theme = block('@theme inline');
    const missing = NAMES.flatMap((n) => [n, `${n}-foreground`]).filter((n) => !theme.includes(`--color-${n}:`));
    expect(missing).toEqual([]);
  });

  it.each([':root {', '.dark {', '.theme-high-contrast,'])('gives each a value in %s', (selector) => {
    const values = block(selector);
    const missing = NAMES.flatMap((n) => [n, `${n}-foreground`]).filter((n) => !values.includes(`--${n}:`));
    expect(missing).toEqual([]);
  });
});
