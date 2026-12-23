/** The money map hides a protected person's account and handles, as the case chart does. */
import { describe, expect, it, mock } from 'bun:test';

mock.module('../src/lib/db.js', () => ({
  default: {
    personCase: {
      findMany: async () => [
        { id: 'l1', personId: 'victim', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE', person: { fullName: 'V', aliases: [], isMinor: false, caseLinks: [] } },
      ],
    },
    ownership: { findMany: async () => [{ phoneId: null, bankAccountId: 'acc-v', vehicleId: null }] },
    transaction: { findMany: async () => [{ fromAccountId: 'acc-v', toAccountId: 'acc-x', amount: 500 }] },
    bankAccount: {
      findMany: async () => [
        { id: 'acc-v', accountNumber: '111122223333', paymentHandles: [{ id: 'vpa-v', vpa: 'victim@upi' }] },
        { id: 'acc-x', accountNumber: '999988887777', paymentHandles: [{ id: 'vpa-x', vpa: 'suspect@upi' }] },
      ],
    },
  },
}));

const { buildUpiGraph } = await import('../src/money/upi-graph.service.js');

describe('money map', () => {
  it('sends nothing that identifies a protected account, and keeps the money flow', async () => {
    const graph = await buildUpiGraph('case-1');
    const text = JSON.stringify(graph);
    for (const secret of ['111122223333', 'victim@upi', 'acc-v', 'vpa-v']) expect(text).not.toContain(secret);
    expect(text).toContain('999988887777');
    expect(text).toContain('suspect@upi');

    const ids = new Set(graph.nodes.map((node) => node.id));
    expect(graph.edges.every((edge) => ids.has(edge.source) && ids.has(edge.target))).toBeTrue();
    expect(graph.edges.find((edge) => edge.type === 'TRANSACTED')).toMatchObject({ target: 'acc-x', amount: 500 });
  });
});
