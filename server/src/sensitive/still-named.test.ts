import { describe, expect, it } from 'bun:test';
import { stillNamed } from './still-named.js';

const named = stillNamed(['Sunita Deshmukh', 'Deshmukh', 'Sunita', 'Sonu', 'सुनीता'], ['9812345678', '50100234567', 'MH12AB1234']);

describe('a second look at masked text', () => {
  it.each([
    ['a longer word', 'mail from sunitadeshmukh98@example.test'],
    ['letters set apart', 'S u n i t a came'],
    ['a line break with a hyphen', 'Desh-\nmukh signed'],
    ['wide letters', 'Ｓｕｎｉｔａ'],
    ['a hidden sign between letters', 'Sun\u200bita'],
    ['codes of JSON', 'by \\u0938\\u0941\\u0928\\u0940\\u0924\\u093e'],
    ['codes of a web page', 'by &#2360;&#2369;&#2344;&#2368;&#2340;&#2366;'],
    ['codes of an address', '?name=%E0%A4%B8%E0%A5%81%E0%A4%A8%E0%A5%80%E0%A4%A4%E0%A4%BE'],
    ['a short name beside a digit', 'Sonu2 called'],
    ['a number with other signs', 'call 98.12--34 56/78'],
    ['a number in Hindi digits', '९८१२३४५६७८'],
    ['a number a spreadsheet shortened', '5.0100234567E+10'],
    ['a plate inside a longer mark', 'XMH-12-AB-1234Z'],
  ])('finds %s', (_how, text) => {
    expect(named(text)).toBe(true);
  });

  it.each(['[Protected person 1] paid [Protected number].', 'Sonuram Patil, 9812345000', 'Ramesh Kumar called her.', ''])('leaves %p alone', (text) => {
    expect(named(text)).toBe(false);
  });

  it('finds nothing when nobody is protected', () => {
    expect(stillNamed([], [])('Sunita')).toBe(false);
  });
});
