/** Request bodies must accept the ids the system really issues. */
import { describe, expect, it } from 'bun:test';
import { randomUUID } from 'crypto';
import { createAccessRequestSchema, createInquirySchema } from '../src/access/access.schemas.js';

describe('access request ids', () => {
  it('accepts the UUID that evidence intake assigns', () => {
    const parsed = createAccessRequestSchema.safeParse({
      linkedCaseId: 'cmxpp6rgr000a01rpj7nrsr58',
      purposeCode: 'ACTIVE_INVESTIGATION',
      justification: 'The same phone number appears in both matters.',
      urgency: 'URGENT',
      items: [{ evidenceFileId: randomUUID(), requestedLevel: 'VIEW' }],
    });
    expect(parsed.success).toBeTrue();
  });

  it('accepts a supervisor account id that is not a cuid', () => {
    const parsed = createInquirySchema.safeParse({ reason: 'Checking a tip received today', supervisorId: 'aQ3fZk09LmNpRs7TuVwXyZ12345678ab' });
    expect(parsed.success).toBeTrue();
  });
});
