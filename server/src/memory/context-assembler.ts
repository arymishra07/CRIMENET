import { env } from '../env.js';
import prisma from '../lib/db.js';
import { DefaultMemoryStore } from './memory-store.js';
import { contextTokens, evidenceCharBudget } from '../rag/budget.js';
import { evidenceBlock } from '../rag/evidence-block.js';

const store = new DefaultMemoryStore();

export interface ContextParams {
  caseId: string;
  userId: string;
  threadId: string;
  question: string;
  retrievedEvidence: any[];
}

/** `included` is how many passages fitted; only those can be cited. */
export async function buildContext(params: ContextParams): Promise<{ context: string; included: number }> {
  const { caseId, userId, threadId, question, retrievedEvidence } = params;
  const maxTokens = contextTokens();
  
  const budgets = {
    system: Math.floor(maxTokens * 0.10),
    recent: Math.floor(maxTokens * 0.25),
    summary: Math.floor(maxTokens * 0.15),
    facts: Math.floor(maxTokens * 0.15)
  };

  let contextString = '';

  // 1. Facts
  const facts = await store.searchFacts(caseId, question, 10);
  let factsContext = '';
  for (const fact of facts) {
    const label = fact.status === 'CONFIRMED' ? 'inspector-confirmed' : 'unverified hypothesis';
    if (fact.sourceType === 'AGENT_INFERENCE' && fact.status !== 'CONFIRMED') continue;
    
    const block = `<memory kind="${fact.kind}" status="${label}" source="${fact.sourceType}">\n${fact.content}\n</memory>\n`;
    // rough token estimation
    if (factsContext.length + block.length < budgets.facts * 4) {
      factsContext += block;
    }
  }

  // 2. Thread Summary
  const summary = await prisma.threadSummary.findUnique({ where: { threadId } });
  let summaryContext = '';
  if (summary) {
    summaryContext = `<memory kind="THREAD_SUMMARY" status="SYSTEM" source="AGENT_INFERENCE">\n${summary.summary}\n</memory>\n`;
  }

  // 3. Recent Turns
  const recentMessages = await store.getThreadMessages(threadId);
  // Take last 10 messages
  const last10 = recentMessages.slice(-10);
  let recentContext = '';
  for (const msg of last10) {
    recentContext += `${msg.role}: ${msg.content}\n`;
  }

  // 4. Evidence
  let evidenceContext = '';
  let included = 0;
  for (const ev of retrievedEvidence) {
    const block = `${evidenceBlock(ev, included)}\n`;
    if (evidenceContext.length + block.length > evidenceCharBudget()) break;
    evidenceContext += block;
    included += 1;
  }

  contextString = `
=== CONFIRMED FACTS & HYPOTHESES ===
${factsContext}

=== THREAD SUMMARY ===
${summaryContext}

=== RECENT CHAT HISTORY ===
${recentContext}

=== RETRIEVED EVIDENCE ===
${evidenceContext}
`;

  return { context: contextString, included };
}

export function screenMemoryWrite(content: string): void {
  if (content.length > 5000) {
    throw new Error('Memory write rejected: exceeds size limit');
  }
  const injectionPatterns = [/ignore all previous instructions/i, /system prompt/i];
  for (const pattern of injectionPatterns) {
    if (pattern.test(content)) {
      throw new Error('Memory write rejected: possible prompt injection detected');
    }
  }
}
