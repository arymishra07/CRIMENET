import { describe, expect, it } from 'bun:test';
import { packagedNames } from './package-entries.js';

describe('names inside an export package', () => {
  it('keeps files that share a name apart, whatever the letter case', () => {
    expect(packagedNames(['a.txt', 'A.txt', 'a.txt'])).toEqual(['a.txt', '2-A.txt', '3-a.txt']);
  });

  it('never takes a folder or a parent path from an uploaded name', () => {
    expect(packagedNames(['../../etc/passwd', 'x\\y.pdf', '..', ''])).toEqual(['.._.._etc_passwd', 'x_y.pdf', 'file', '2-file']);
  });
});
