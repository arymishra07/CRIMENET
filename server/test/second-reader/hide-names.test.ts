/** What is taken out of a page before it leaves, and put back into what comes back. All names are invented. */
import { beforeEach, describe, expect, it } from 'bun:test';
import { secondReaderWorld, standInNetwork } from '../helpers/second-reader.js';

const world = secondReaderWorld();
const net = standInNetwork();
const { hideNames } = await import('../../src/second-reader/hide-names.js');

const probed = net.names;
const found = (...entities: Array<[string, string]>) => (text: string) => [...probed(text), ...entities.map(([name, label]) => ({ text: name, label, source: 'model' }))];
const hide = (lines: string[]) => hideNames('case-1', lines);

beforeEach(() => {
  world.reset();
  net.names = probed;
});

describe('a page', () => {
  it('leaves without names, phones, accounts, tax numbers, mail and addresses, and keeps its numbers, dates and sums', async () => {
    net.names = found(['Kalindi Verma', 'person'], ['Meerut', 'location']);
    const lines = [
      'Invoice No. ZT/2026/118    Date 04/03/2026',
      'Bill to: Kalindi Verma, Meerut',
      'Mobile 98765 43210    kalindi@example.invalid',
      'GSTIN 09ABCDE1234F1Z5',
      'A/c 001234567890',
      '221B Shastri Nagar, Meerut - 250001',
      'Total    ₹ 1,23,456.00',
    ];
    const hidden = await hide(lines);
    expect(hidden.text).not.toMatch(/Kalindi|Meerut|98765|example\.invalid|ABCDE1234F|001234567890|Shastri|250001/);
    expect(hidden.text.split('\n')).toHaveLength(lines.length);
    expect(hidden.text).toContain('Invoice No. ZT/2026/118    Date 04/03/2026');
    expect(hidden.text).toContain('Total    ₹ 1,23,456.00');
    expect(hidden.text.split('\n').map(hidden.restore)).toEqual(lines);
    expect(hidden.count).toBeGreaterThanOrEqual(6);
  });

  it('in Hindi loses its names too', async () => {
    net.names = found(['आशा देवी', 'person']);
    const hidden = await hide(['ग्राहक: आशा देवी', 'पता: बस अड्डे के पास, नमूनापुर', 'कुल राशि    ५००']);
    expect(hidden.text).toBe('ग्राहक: [PERSON_1]\nपता: [ADDRESS_1]\nकुल राशि    ५००');
  });

  it('loses who is on record in the case, also under another name, and one name has one token', async () => {
    world.store.personCase!.push({ caseId: 'case-1', personId: 'p', sensitivity: 'NONE', person: { fullName: 'Ram', aliases: ['Chhotu'], isMinor: false, caseLinks: [] } });
    const { text } = await hide(['Ram and CHHOTU', 'Program for Ram']);
    expect(text).toBe('[PERSON_1] and [PERSON_2]\nProgram for [PERSON_1]');
  });

  it('is not changed when it holds none of these, and a token printed in it stays what it is', async () => {
    const hidden = await hide(['Total 500', 'See [PERSON_1]']);
    expect([hidden.text, hidden.count, hidden.restore('[PERSON_1]')]).toEqual(['Total 500\nSee [PERSON_1]', 0, '[PERSON_1]']);
  });
});

describe('nothing is sent when names cannot be hidden', () => {
  const refused = (lines: string[]) => hide(lines).then(() => null, (error) => error as { statusCode: number; message: string });

  it('because the names service is down', async () => {
    net.names = () => { throw new Error('down'); };
    expect(await refused(['Total 500'])).toMatchObject({ statusCode: 503, message: 'The names service did not answer. Names could not be hidden, so nothing was sent.' });
  });

  it('because it runs without its models and finds only what has a fixed form', async () => {
    net.names = () => [{ text: 'Meerut', label: 'location', source: 'rule' }];
    expect(await refused(['Total 500'])).toMatchObject({ statusCode: 503, message: expect.stringContaining('running without its models') });
  });
});
