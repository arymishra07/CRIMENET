/** Part A: one unclear field of an invented police report. The provider is a local stand-in, not the real model. */
import { beforeEach, describe, expect, it } from 'bun:test';
import { A_FILE, OFFICER, PNG, secondReaderWorld, standInNetwork } from '../helpers/second-reader.js';

const world = secondReaderWorld();
const net = standInNetwork();
const { askAboutField, placeToShow, sameAs } = await import('../../src/second-reader/fir-fields.js');
const { OtherBytes } = await import('../../src/evidence/copies/checked-stream.js');
const { secondReaderView } = await import('../../src/second-reader/view.service.js');

const value = (field: string, status: string, file: string | null, picture: string | null, more = {}) => ({ kind: 'digits', field, status, file, picture, rect: [100, 50, 160, 62], ...more });
const CHECK = {
  isFir: true, notCompared: null, same: 3,
  values: [
    value('firNumber', 'different', '0043', '0042'), value('policeStation', 'file_only', 'नमूनापुर', 'नमनापर', { kind: 'text', unclear: true }),
    value('year', 'same', '2026', '2026'), value('diaryEntry', 'different', '28', '23', { rect: null }), value('registeredAt', 'not_compared', '05/02/2026 18:30', null),
  ],
};
const ask = (field: string, page = 1) => askAboutField({ caseId: 'case-1', evidenceFileId: A_FILE.id, page, field, officerId: OFFICER.id });
/** The working copy, never the original, and what has to be found there. */
const COPY = { storageKey: 'working/file-1/copy', sha256: 'a'.repeat(64) };
const failed = (work: Promise<unknown>) => work.then(() => { throw new Error('It was answered'); }, (error) => error as { statusCode: number; message: string });
const says = (text: string | null, missing: string | null = null, instruction_in_document = false) => () => ({ value: { text, missing, instruction_in_document }, model: 'claude-opus-5-6' });
const placeOf = async (field: string) => (await secondReaderView(A_FILE.id)).report.find((one) => one.field === field)!;

beforeEach(() => {
  world.reset();
  world.store.evidencePage!.push({ evidenceFileId: A_FILE.id, page: 1, textCheck: structuredClone(CHECK) });
  net.sent.length = net.cutOuts.length = net.elsewhere.length = 0;
  net.answer = says('0042');
});

describe('the officer', () => {
  it('is offered the fields where our two readings do not agree and whose place is known, and no others', async () => {
    const view = await secondReaderView(A_FILE.id);
    expect(view.report.map(({ field, file, picture, asked, third }) => [field, file, picture, asked, third])).toEqual([
      ['firNumber', '0043', '0042', null, null], ['policeStation', 'नमूनापुर', 'नमनापर', null, null],
    ]);
    expect(view.parts).toEqual([{ part: 'fir-fields', refusal: null }, { part: 'bill-fields', refusal: null }]);
    expect(view.bill).toBeNull();
  });

  it('sees a third reading beside the other two, which stay as they are', async () => {
    await ask('firNumber');
    expect(await placeOf('firNumber')).toMatchObject({ file: '0043', picture: '0042', third: { text: '0042', missing: null, sameAs: 'picture' }, asked: { state: 'DONE', model: 'claude-opus-5-6', why: null } });
    expect(world.store.evidencePage![0]!.textCheck).toEqual(CHECK);
  });

  it('is told that a field cannot be read or is empty, which is an answer', async () => {
    net.answer = says(null, 'unreadable');
    await ask('firNumber');
    expect(await placeOf('firNumber')).toMatchObject({ third: { text: null, missing: 'unreadable', sameAs: null }, asked: { state: 'DONE' } });
  });

  it('is told of an error as an error, with both readings still there', async () => {
    net.answer = () => ({ value: {}, stop: 'refusal' });
    expect((await failed(ask('firNumber'))).statusCode).toBe(503);
    expect(await placeOf('firNumber')).toMatchObject({ file: '0043', picture: '0042', third: null, asked: { state: 'ERROR', why: expect.stringContaining('This is an error, not a result') } });
    net.answer = says('0042');
    await ask('firNumber');
    net.answer = () => ({ status: 500 });
    expect((await ask('firNumber')).state).toBe('DONE'); // stored: not asked again
  });

  it('sees nothing of it when it is switched off, and why nothing is sent when it is on', async () => {
    world.env.CLAUDE_FEATURES = '';
    expect(await secondReaderView(A_FILE.id)).toEqual({ parts: [], report: [], bill: null });
    world.env.CLAUDE_FEATURES = 'fir-fields';
    world.store.case![0]!.classification = 'SENSITIVE';
    expect((await secondReaderView(A_FILE.id)).parts).toEqual([{ part: 'fir-fields', refusal: expect.stringContaining('not marked routine') }]);
  });
});

describe('the place that is shown', () => {
  const at = (field: string, file: string | null, picture: string | null) => placeToShow({ field: field as never, file, picture, rect: [100, 50, 160, 62] });
  it('goes on to the right of a date where neither reading found the time that is printed beside it', () => {
    expect(at('registeredAt', '02/03/2026', null)).toEqual([100, 50, 280, 62]);
    expect(at('receivedAt', null, '02/03/2026')).toEqual([100, 50, 280, 62]);
  });
  it('is the place itself where the time was found, and for the dates of the offence, whose times stand elsewhere', () => {
    expect(at('registeredAt', '02/03/2026', '02/03/2026 09:30')).toEqual([100, 50, 160, 62]);
    expect(at('occurredFrom', '01/03/2026', null)).toEqual([100, 50, 160, 62]);
    expect(at('informant', 'रहीम शेख', null)).toEqual([100, 50, 160, 62]);
  });
  it('is the whole row for acts and sections, which stand in different columns', async () => {
    world.store.evidencePage![0]!.textCheck.values.push(value('actsAndSections', 'file_only', 'भारतीय न्याय संहिता', null, { kind: 'text' }));
    net.answer = says('भारतीय न्याय संहिता (बी एन एस), 2023 305');
    await ask('actsAndSections');
    expect(net.cutOuts).toEqual([{ ...COPY, page: 1, rect: [0, 50, 10_000, 62] }]);
  });
});

describe('what leaves', () => {
  it('is the cut-out of that one field, without what we read in it', async () => {
    await ask('firNumber');
    expect(net.cutOuts).toEqual([{ ...COPY, page: 1, rect: [100, 50, 160, 62] }]);
    expect(net.sent).toHaveLength(1);
    const { body, request } = net.sent[0]!;
    expect(request.messages[0]!.content.filter(({ type }) => type === 'image').map(({ source }) => source!.data)).toEqual([PNG.toString('base64')]);
    expect(body).not.toMatch(/0043|0042|नमूनापुर|case-1|file-1|one\.pdf|First Officer/);
    expect(world.audited[0]!.metadata).toMatchObject({ picture: true, target: 'firNumber' });
  });

  it('is nothing where both readings agree, the place is not known, or the page is another one', async () => {
    for (const [field, page] of [['year', 1], ['diaryEntry', 1], ['registeredAt', 1], ['firNumber', 2]] as const) expect((await failed(ask(field, page))).statusCode).toBe(409);
    expect([net.sent, net.cutOuts]).toEqual([[], []]);
  });

  it('is nothing when pictures may not be sent, or the field covers too much of the page', async () => {
    world.env.CLAUDE_SEND_PICTURES = false;
    expect((await failed(ask('firNumber'))).statusCode).toBe(403);
    expect(net.cutOuts).toEqual([]);
    world.env.CLAUDE_SEND_PICTURES = true;
    const network = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => (String(url).endsWith('/cut-out') ? new Response('', { status: 413 }) : network(url, init))) as unknown as typeof fetch;
    try {
      expect((await failed(ask('firNumber'))).statusCode).toBe(422);
    } finally {
      globalThis.fetch = network;
    }
    expect(net.sent).toEqual([]);
  });

  it('is nothing when the stored file is not the one that was received', async () => {
    const network = globalThis.fetch;
    globalThis.fetch = (async (url: string, init: RequestInit) => (String(url).endsWith('/cut-out') ? new Response('', { status: 409 }) : network(url, init))) as unknown as typeof fetch;
    try {
      // `withWorkingCopy` knows this error: it throws the copy away and makes a new one from the original.
      expect(await failed(ask('firNumber'))).toBeInstanceOf(OtherBytes);
    } finally {
      globalThis.fetch = network;
    }
    expect(net.sent).toEqual([]);
  });
});

describe('what comes back', () => {
  it('is kept as an answer about this field only, whatever instruction the picture held', async () => {
    net.answer = says('0042', null, true);
    await ask('firNumber');
    const [row] = world.store.secondReading!;
    expect(row!.result).toEqual({ text: '0042', missing: null, instructionInDocument: true });
    expect((await placeOf('firNumber')).asked!.instructionInDocument).toBe(true);
    expect((await placeOf('policeStation')).asked).toBeNull();
  });

  it('is an error when it gives neither a text nor the reason for having none, or both', async () => {
    for (const [i, given] of [says(null), says('0042', 'unreadable'), says('  ')].entries()) {
      world.store.evidencePage![0]!.textCheck.values[0].rect = [100, 50, 170 + i, 62];
      net.answer = given;
      expect((await failed(ask('firNumber'))).statusCode).toBe(503);
      expect(world.store.secondReading!.at(-1)).toMatchObject({ state: 'ERROR', error: 'WRONG_FORM', result: null });
    }
  });

  it('is compared with ours by our own code', () => {
    const number = { field: 'firNumber' as const, file: '0043', picture: '0042' };
    expect([sameAs(number, '0043'), sameAs(number, '0042'), sameAs(number, '0049'), sameAs(number, null)]).toEqual(['file', 'picture', 'neither', null]);
    expect(sameAs({ ...number, picture: null }, '0043')).toBe('file');
    expect(sameAs({ ...number, picture: '0043' }, '0043')).toBe('both');
    // A character that could not be read is no agreement.
    expect(sameAs(number, '004\uFFFD')).toBe('neither');
    expect(sameAs({ field: 'policeStation', file: 'नमूनापुर', picture: 'नमनापर' }, 'नमूनापुर')).toBe('file');
  });
});
