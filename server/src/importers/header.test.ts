import { describe, expect, it } from 'bun:test';
import { matchProfile } from './header.js';

describe('recognising call record columns', () => {
  it('knows the usual ways the two numbers are headed', async () => {
    for (const [a, b] of [
      ['Calling Number', 'Called Number'],
      ['A Party Number', 'B Party Number'],
      ['Calling No.', 'Called No.'],
    ]) {
      const { suggestedMapping } = await matchProfile([a!, b!, 'Call Date Time', 'Call Duration']);
      expect(Object.keys(suggestedMapping).sort()).toEqual(['aParty', 'bParty', 'callDatetime', 'duration']);
    }
  });
});

describe('recognising bank statement columns', () => {
  it('knows the abbreviated amount headings Indian banks print', async () => {
    const { suggestedMapping } = await matchProfile(['Date', 'Narration', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance']);
    expect(suggestedMapping).toMatchObject({ withdrawal: 'withdrawalamt', deposit: 'depositamt' });
  });
});
