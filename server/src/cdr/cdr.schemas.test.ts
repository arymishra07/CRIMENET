import { describe, expect, it } from 'bun:test';
import { CommonNumbersRequestSchema, FirstLastContactRequestSchema, FollowUpCallsRequestSchema, TopContactsRequestSchema } from './cdr.schemas.js';

describe('numbers asked about', () => {
  it('are rewritten the way call records store them', () => {
    expect(TopContactsRequestSchema.parse({ target: '98000 00001' }).target).toBe('+919800000001');
    expect(TopContactsRequestSchema.parse({ target: '+919800000001' }).target).toBe('+919800000001');
    expect(CommonNumbersRequestSchema.parse({ targets: ['09800000001', '919800000002'] }).targets).toEqual([
      '+919800000001',
      '+919800000002',
    ]);
    expect(FirstLastContactRequestSchema.parse({ target: '9800000001', counterparty: '9800000002' }).counterparty).toBe('+919800000002');
    expect(FollowUpCallsRequestSchema.parse({ a: '9800000001', b: '9800000002' })).toMatchObject({ a: '+919800000001', b: '+919800000002' });
  });

  it('are left as typed when they are not a phone number', () => {
    expect(TopContactsRequestSchema.parse({ target: '12' }).target).toBe('12');
  });
});
