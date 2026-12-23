import prisma from '../lib/db.js';
import { loadCasePeople, protectedAssets } from '../cases/case-entities.service.js';

export interface UpiGraphResult {
  nodes: {
    id: string;
    type: 'ACCOUNT' | 'VPA';
    label: string;
    isCashOutPoint?: boolean;
  }[];
  edges: {
    source: string;
    target: string;
    type: 'HAS_VPA' | 'TRANSACTED';
    /** For TRANSACTED: every transfer from source to target, added up. */
    amount?: number;
    count?: number;
  }[];
}

export async function buildUpiGraph(caseId: string): Promise<UpiGraphResult> {
  const nodes: UpiGraphResult['nodes'] = [];
  const edges: UpiGraphResult['edges'] = [];

  // Get all transactions in the case
  const txs = await prisma.transaction.findMany({
    where: { caseId },
    select: {
      fromAccountId: true,
      toAccountId: true,
      amount: true,
    }
  });

  const accountIds = new Set<string>();
  txs.forEach(tx => {
    if (tx.fromAccountId) accountIds.add(tx.fromAccountId);
    if (tx.toAccountId) accountIds.add(tx.toAccountId);
  });

  const accounts = await prisma.bankAccount.findMany({
    where: { id: { in: Array.from(accountIds) } },
    include: { paymentHandles: true }
  });

  const accountStats = new Map<string, { in: number; out: number }>();
  accounts.forEach(a => accountStats.set(a.id, { in: 0, out: 0 }));

  txs.forEach(tx => {
    if (tx.toAccountId) {
      const stats = accountStats.get(tx.toAccountId);
      if (stats) stats.in += Number(tx.amount);
    }
    if (tx.fromAccountId) {
      const stats = accountStats.get(tx.fromAccountId);
      if (stats) stats.out += Number(tx.amount);
      
    }
  });

  // One edge per direction between two accounts, carrying what moved along it.
  const moved = new Map<string, UpiGraphResult['edges'][number]>();
  for (const tx of txs) {
    if (!tx.fromAccountId || !tx.toAccountId) continue;
    const key = `${tx.fromAccountId}>${tx.toAccountId}`;
    const edge = moved.get(key) ?? { source: tx.fromAccountId, target: tx.toAccountId, type: 'TRANSACTED' as const, amount: 0, count: 0 };
    edge.amount = edge.amount! + Number(tx.amount);
    edge.count = edge.count! + 1;
    moved.set(key, edge);
  }
  edges.push(...moved.values());

  // A protected person's account and its handles leave the server as on the case chart: unnamed,
  // under stand-in ids.
  const hidden = await protectedAssets((await loadCasePeople(caseId)).protectedIds);
  const standIns = new Map<string, string>();
  const standIn = (id: string) => {
    const shown = standIns.get(id) ?? `protected-${standIns.size + 1}`;
    standIns.set(id, shown);
    return shown;
  };

  accounts.forEach(acc => {
    const masked = hidden.has(acc.id);
    const accountId = masked ? standIn(acc.id) : acc.id;
    const stats = accountStats.get(acc.id);
    let isCashOutPoint = false;
    
    // Cash-out point heuristic: mostly money out (or money out to external)
    if (stats && stats.in > 0 && stats.out > 0) {
      if (stats.out / stats.in > 0.8) {
        isCashOutPoint = true;
      }
    }

    nodes.push({
      id: accountId,
      type: 'ACCOUNT',
      label: masked ? 'Protected account' : acc.accountNumber,
      isCashOutPoint,
    });

    acc.paymentHandles.forEach(vpa => {
      const handleId = masked ? standIn(vpa.id) : vpa.id;
      nodes.push({
        id: handleId,
        type: 'VPA',
        label: masked ? 'Protected handle' : vpa.vpa,
      });
      edges.push({
        source: accountId,
        target: handleId,
        type: 'HAS_VPA'
      });
    });
  });

  for (const edge of edges) {
    edge.source = standIns.get(edge.source) ?? edge.source;
    edge.target = standIns.get(edge.target) ?? edge.target;
  }

  return { nodes, edges };
}
