/** Which sections are a sexual offence, whatever the catalogue forgot to say. */
import { describe, expect, it } from 'bun:test';
import { isSexualOffence } from './sexual-offence.js';

const section = (act: 'BNS' | 'BNSS' | 'IPC' | 'SPECIAL', code: string, title = 'A section', isMarked = false) => isSexualOffence({ act, code, title, isSexualOffence: isMarked });

describe('a section is a sexual offence', () => {
  it('by its number: BNS 64 to 71, IPC 376 with its letters, POCSO', () => {
    for (const code of ['BNS_64', 'BNS_65(2)', 'BNS-70', '71', 'BNS 69']) expect([code, section('BNS', code)]).toEqual([code, true]);
    for (const code of ['IPC_376', 'IPC 376AB', '376-D', 'IPC_376(2)(n)']) expect([code, section('IPC', code)]).toEqual([code, true]);
    expect(section('SPECIAL', 'POCSO_4')).toBe(true);
    expect(section('SPECIAL', 'S_4', 'Protection of Children from Sexual Offences Act, section 4')).toBe(true);
  });

  it('or because the catalogue says so', () => {
    expect(section('SPECIAL', 'IT_67B', 'A section', true)).toBe(true);
  });

  it('and nothing else is', () => {
    for (const code of ['BNS_63', 'BNS_72', 'BNS_640', 'BNS_303', 'BNS']) expect([code, section('BNS', code)]).toEqual([code, false]);
    for (const code of ['IPC_375', 'IPC_37', 'IPC_420']) expect([code, section('IPC', code)]).toEqual([code, false]);
    // The same number in another act is another matter.
    expect(section('BNSS', 'BNSS_64')).toBe(false);
    expect(section('SPECIAL', 'IT_66', 'Computer related offences')).toBe(false);
    expect(section('BNS', '376')).toBe(false);
  });
});
