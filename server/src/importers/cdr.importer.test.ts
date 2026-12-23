import { expect, test, describe } from 'bun:test';
import { normaliseCdrRows } from './cdr.importer.js';
import type { ColumnMapping, ImportProfileDef } from './types.js';

describe('cdr.importer', () => {
  test('normalises CDR row, assigning IMEI to target based on direction', async () => {
    async function* rows() {
      yield { aparty: '9876543210', bparty: '9123456780', date: '15/04/2026', time: '14:30:00', dir: 'MO', imei: '123' };
      yield { aparty: '9876543210', bparty: '9123456780', date: '15/04/2026', time: '14:35:00', dir: 'MT', imei: '123' };
    }
    const mapping: ColumnMapping = { aParty: 'aparty', bParty: 'bparty', callDate: 'date', callTime: 'time', direction: 'dir', imei: 'imei' };
    
    const results = [];
    for await (const r of normaliseCdrRows(rows(), mapping, null)) {
      results.push(r);
    }
    
    expect(results.length).toBe(2);
    // MO: subject is aParty
    expect((results[0] as any).row.targetMsisdn).toBe('+919876543210');
    // MT: subject is bParty
    expect((results[1] as any).row.targetMsisdn).toBe('+919123456780');
  });
});

describe('cdr.importer call types', () => {
  const mapping: ColumnMapping = { aParty: 'a', bParty: 'b', callDatetime: 'at', callType: 'type', direction: 'dir', duration: 'dur' };

  async function parse(type: string, dir = '', dur = '') {
    async function* rows() {
      yield { a: '9876543210', b: '9123456780', at: '15/04/2026 14:30:00', type, dir, dur };
    }
    for await (const r of normaliseCdrRows(rows(), mapping, null)) {
      if ('error' in r) throw new Error(r.error);
      return r.row;
    }
    throw new Error('no result');
  }

  test('SMS records are stored as SMS, not as voice calls', async () => {
    expect((await parse('SMS_MO')).callType).toBe('SMS_MO');
    expect((await parse('SMS-MT')).callType).toBe('SMS_MT');
    expect((await parse('SMS', 'MT')).callType).toBe('SMS_MT');
    expect((await parse('SMS', 'MO')).callType).toBe('SMS_MO');
  });

  test('voice codes keep working, and "mobile terminated" is incoming', async () => {
    expect((await parse('MOC')).callType).toBe('VOICE_MO');
    expect((await parse('MTC')).callType).toBe('VOICE_MT');
    expect((await parse('Mobile Terminated')).callType).toBe('VOICE_MT');
    expect((await parse('VOICE', 'IN')).callType).toBe('VOICE_MT');
  });

  test('without a direction column the call type decides who the subject is', async () => {
    const row = await parse('SMS_MT');
    expect([row.direction, row.targetMsisdn]).toEqual(['MT', '+919123456780']);
  });

  test('clock-style durations are read, and unreadable ones are left empty', async () => {
    expect((await parse('MOC', '', '00:01:30')).durationSeconds).toBe(90);
    expect((await parse('MOC', '', '45')).durationSeconds).toBe(45);
    expect((await parse('MOC', '', '1 min')).durationSeconds).toBeNull();
  });
});

describe('call list of a phone, as a forensic unit writes it', () => {
  const mapping: ColumnMapping = { aParty: 'from', bParty: 'to', callDate: 'date', callTime: 'time', timeZone: 'zone', callType: 'type', direction: 'dir' };

  async function parse(row: Record<string, string>, options = {}) {
    async function* rows() {
      yield { from: '9876543210', to: '9123456780', date: '2026-04-15', time: '14:30:00', zone: '', type: 'Voice', dir: 'Incoming', ...row };
    }
    for await (const r of normaliseCdrRows(rows(), mapping, null, options)) return r;
    throw new Error('no result');
  }
  const read = async (row: Record<string, string>, options = {}) => {
    const r = await parse(row, options);
    if ('error' in r) throw new Error(r.error);
    return r.row;
  };

  test('incoming, outgoing and missed say whose phone it is', async () => {
    const side = async (dir: string, type = 'Voice') => {
      const { direction, callType, targetMsisdn } = await read({ dir, type });
      return [direction, callType, targetMsisdn];
    };
    expect(await side('Incoming')).toEqual(['MT', 'VOICE_MT', '+919123456780']);
    expect(await side('Outgoing')).toEqual(['MO', 'VOICE_MO', '+919876543210']);
    expect(await side('Missed')).toEqual(['MT', 'VOICE_MT', '+919123456780']);
    expect(await side('Incoming', 'SMS')).toEqual(['MT', 'SMS_MT', '+919123456780']);
  });

  test('a stated time zone is used, and Indian time only when none is stated', async () => {
    const at = async (zone: string) => (await read({ zone })).occurredAtUtc.toISOString();
    expect(await at('UTC+00:00')).toBe('2026-04-15T14:30:00.000Z');
    expect(await at('UTC')).toBe('2026-04-15T14:30:00.000Z');
    expect(await at('GMT-4')).toBe('2026-04-15T18:30:00.000Z');
    expect(await at('+0530')).toBe('2026-04-15T09:00:00.000Z');
    expect(await at('America/New_York')).toBe('2026-04-15T18:30:00.000Z');
    expect(await at('IST')).toBe('2026-04-15T09:00:00.000Z');
    expect(await at('')).toBe('2026-04-15T09:00:00.000Z');
  });

  test('a time zone nobody can read leaves the row out instead of guessing', async () => {
    expect(await parse({ zone: 'local' })).toMatchObject({ error: 'Time zone not understood: local' });
    expect(await parse({ zone: 'UTC+27' })).toMatchObject({ error: 'Time zone not understood: UTC+27' });
  });

  test('ten digits are read for the country the officer named', async () => {
    const { aParty, bParty } = await read({ from: '7035550143', to: '+12025550143' }, { country: 'US' });
    expect([aParty, bParty]).toEqual(['+17035550143', '+12025550143']);
  });
});
