/** A text file that holds a statement or a call list is offered for import; any other text is not. */
import { describe, expect, it } from 'bun:test';
import { typeOfTable } from './good-rows.js';
import { openTextTable } from './read-text-table.js';

const typeOf = (text: string) => typeOfTable(openTextTable(Buffer.from(text)));

describe('a table in a .txt file', () => {
  it('is known by its rows', async () => {
    expect(await typeOf('Statement of account\nDate        Narration          Debit      Credit     Balance\n01/03/2026  Rent for March     12,000.00             88,000.00\n03/03/2026  Sale of scrap                 4,500.00   92,500.00\n05/03/2026  Diesel             2,150.00              90,350.00\n')).toBe('BANK_STATEMENT');
    expect(await typeOf('A Party|B Party|Call Date|Call Time|Duration\n9811100001|9811100002|01/03/2026|10:15:00|42\n9811100001|9811100003|01/03/2026|11:20:00|7\n')).toBe('CDR');
  });

  it('is not seen in a letter or a chat', async () => {
    expect(await typeOf('Dear Sir,\nOn 01/03/2026 I paid Rs 500 to the driver.\nThe balance is still due, and the date is not fixed.\n')).toBeNull();
    expect(await typeOf('[01/03/2026, 10:15] Ravi: come to the godown\n[01/03/2026, 10:16] Asha: which date\n')).toBeNull();
    expect(await typeOf('')).toBeNull();
  });
});
