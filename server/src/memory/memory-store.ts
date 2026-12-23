import prisma from '../lib/db.js';
import { env } from '../env.js';
import { withCaseData } from '../security/case-data.js';
import { AppError } from '../types/app-error.js';
import crypto from 'node:crypto';
import type { CaseJournalEntry as JournalEntry, ChatThreadStatus, FactKind, FactSourceType, FactStatus, JournalEntryKind } from '../generated/prisma/client.js';
import { getVectorStore } from '../providers/vector-store.factory.js';
import { OpenAIEmbeddingProvider } from '../providers/embedding.provider.js';
import { featureState } from '../config/features.js';

export interface MessagePayload {
  role: string;
  content: string;
  citations?: any;
  toolCalls?: any;
}

export interface FactPayload {
  kind: FactKind;
  content: string;
  sourceType: FactSourceType;
  sourceRef: any;
}

export interface MemoryStore {
  // Threads & Messages
  addMessage(threadId: string, caseId: string, userId: string, message: MessagePayload): Promise<void>;
  getThreadMessages(threadId: string): Promise<any[]>;
  listThreads(caseId: string, userId: string): Promise<any[]>;
  archiveThread(threadId: string, userId: string): Promise<void>;
  
  // Facts (Semantic)
  addFact(caseId: string, userId: string, payload: FactPayload): Promise<any>;
  updateFactStatus(factId: string, userId: string, status: FactStatus): Promise<string>;
  searchFacts(caseId: string, query: string, topK?: number): Promise<any[]>;
  
  // Journal (Episodic)
  addJournalEntry(caseId: string, userId: string, kind: JournalEntryKind, summary: string, refs: any): Promise<void>;
  searchJournal(caseId: string, query: string, topK?: number): Promise<any[]>;
  listJournal(caseId: string, limit: number): Promise<JournalEntry[]>;
}

export class DefaultMemoryStore implements MemoryStore {
  private store = getVectorStore();
  private embeddingProvider = new OpenAIEmbeddingProvider();

  private async embedText(caseId: string, text: string): Promise<number[]> {
    const vecs = await withCaseData(caseId, () => this.embeddingProvider.embed([text]));
    return vecs[0]!;
  }

  /** Without an embedding model notes are still kept and read; only search by meaning is off. */
  private get canSearchByMeaning(): boolean {
    return featureState(env, 'embeddings').configured;
  }

  private generateHash(content: string, prevHash?: string): string {
    const hash = crypto.createHash('sha256');
    if (prevHash) hash.update(prevHash);
    hash.update(content);
    return hash.digest('hex');
  }

  // ── Threads & Messages ──────────────────────────────────────────────────

  async addMessage(threadId: string, caseId: string, userId: string, message: MessagePayload): Promise<void> {
    await prisma.chatThread.upsert({
      where: { id: threadId },
      update: {},
      create: { id: threadId, caseId, userId, status: 'ACTIVE' }
    });

    await prisma.chatMessage.create({
      data: {
        threadId,
        role: message.role,
        content: message.content,
        citations: message.citations ?? {},
        toolCalls: message.toolCalls ?? {},
        tokenCount: Math.ceil(message.content.length / 4) // rough estimate
      }
    });
  }

  async getThreadMessages(threadId: string): Promise<any[]> {
    return prisma.chatMessage.findMany({
      where: { threadId, redactedAt: null },
      orderBy: { createdAt: 'asc' }
    });
  }

  async listThreads(caseId: string, userId: string): Promise<any[]> {
    return prisma.chatThread.findMany({
      where: { caseId, userId, archivedAt: null },
      orderBy: { createdAt: 'desc' }
    });
  }

  async archiveThread(threadId: string, userId: string): Promise<void> {
    const thread = await prisma.chatThread.findUnique({ where: { id: threadId } });
    if (!thread || thread.userId !== userId) throw AppError.notFound(404, 'Thread not found');

    await prisma.chatThread.update({
      where: { id: threadId },
      data: { archivedAt: new Date(), status: 'RESOLVED' }
    });
  }

  // ── Facts (Semantic Memory) ─────────────────────────────────────────────

  async addFact(caseId: string, userId: string, payload: FactPayload): Promise<any> {
    const latestFact = await prisma.caseFact.findFirst({
      where: { caseId },
      orderBy: { id: 'desc' }
    });
    const prevHash = latestFact?.entryHash || null;
    const entryHash = this.generateHash(payload.content, prevHash || undefined);

    const fact = await prisma.caseFact.create({
      data: {
        caseId,
        createdById: userId,
        kind: payload.kind,
        content: payload.content,
        sourceType: payload.sourceType,
        sourceRef: payload.sourceRef,
        status: payload.sourceType === 'AGENT_INFERENCE' ? 'PROPOSED' : 'CONFIRMED',
        entryHash,
        prevHash
      }
    });

    if (!this.canSearchByMeaning) return fact;

    // Vectorise
    const embedding = await this.embedText(caseId, payload.content);
    await this.store.upsert(`mem:${caseId}`, [{
      id: `fact:${fact.id}`,
      values: embedding,
      metadata: { type: 'fact', factId: fact.id }
    }]);

    return fact;
  }

  /** Returns the case the fact belongs to, for the audit record. */
  async updateFactStatus(factId: string, userId: string, status: FactStatus): Promise<string> {
    const fact = await prisma.caseFact.findUnique({ where: { id: factId } });
    if (!fact) throw AppError.notFound(404, 'Fact not found');

    await prisma.caseFact.update({
      where: { id: factId },
      data: { status }
    });
    return fact.caseId;
  }

  async searchFacts(caseId: string, query: string, topK: number = 5): Promise<any[]> {
    if (!this.canSearchByMeaning) {
      return prisma.caseFact.findMany({
        where: { caseId, status: 'CONFIRMED', validTo: null },
        orderBy: { id: 'desc' },
        take: topK,
      });
    }
    const embedding = await this.embedText(caseId, query);
    const result = await this.store.query(`mem:${caseId}`, {
      vector: embedding,
      topK,
      filter: { type: 'fact' }
    });

    const factIds = result.map(m => m.metadata?.factId as string).filter(Boolean);
    if (factIds.length === 0) return [];

    return prisma.caseFact.findMany({
      where: {
        id: { in: factIds },
        status: 'CONFIRMED',
        validTo: null
      }
    });
  }

  // ── Journal (Episodic Memory) ───────────────────────────────────────────

  async addJournalEntry(caseId: string, userId: string, kind: JournalEntryKind, summary: string, refs: any): Promise<void> {
    const entry = await prisma.caseJournalEntry.create({
      data: { caseId, userId, kind, summary, refs }
    });
    if (!this.canSearchByMeaning) return;

    const embedding = await this.embedText(caseId, summary);
    await this.store.upsert(`mem:${caseId}`, [{
      id: `journal:${entry.id}`,
      values: embedding,
      metadata: { type: 'journal', entryId: entry.id }
    }]);
  }

  /** Most recent entries first. No embedding call: nothing is being searched for. */
  listJournal(caseId: string, limit: number): Promise<JournalEntry[]> {
    return prisma.caseJournalEntry.findMany({ where: { caseId }, orderBy: { createdAt: 'desc' }, take: limit });
  }

  async searchJournal(caseId: string, query: string, topK: number = 5): Promise<any[]> {
    if (!this.canSearchByMeaning) return this.listJournal(caseId, topK);
    const embedding = await this.embedText(caseId, query);
    const result = await this.store.query(`mem:${caseId}`, {
      vector: embedding,
      topK,
      filter: { type: 'journal' }
    });

    const entryIds = result.map(m => m.metadata?.entryId as string).filter(Boolean);
    if (entryIds.length === 0) return [];

    return prisma.caseJournalEntry.findMany({
      where: { id: { in: entryIds } },
      orderBy: { createdAt: 'desc' }
    });
  }
}
