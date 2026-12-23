import type { Request, Response } from 'express';
import { z } from 'zod';
import { AppResponse } from '../types/app-response.js';
import { logAuditAction } from '../audit/audit.service.js';
import { sessionUser } from '../auth/session-user.js';
import { DefaultMemoryStore } from '../memory/memory-store.js';
import { eraseThread } from '../memory/memory-erasure.service.js';
import { maskForCase } from '../sensitive/protected-text.js';

const store = new DefaultMemoryStore();

const FactSchema = z.object({
  kind: z.enum(['FACT', 'HYPOTHESIS', 'DECISION', 'TODO']),
  content: z.string().min(1).max(10_000),
  sourceType: z.enum(['EVIDENCE', 'USER', 'AGENT_INFERENCE']),
  sourceRef: z.json(),
});

const statusByAction = { confirm: 'CONFIRMED', reject: 'REJECTED', supersede: 'SUPERSEDED' } as const;
const actionSchema = z.enum(['confirm', 'reject', 'supersede']);

export class MemoryController {
  static async listThreads(req: Request, res: Response) {
    const user = sessionUser(req);
    const caseId = req.params.caseId as string;
    const threads = await store.listThreads(caseId, user.id);
    await logAuditAction({
      userId: user.id, action: 'READ', caseId, resourceType: 'chat_thread', resourceId: caseId,
      metadata: { threads: threads.length }, ipAddress: req.ip,
    });
    return AppResponse.ok(res, 'OK', { threads: await maskForCase(caseId, threads) });
  }

  /** The route has already established that the thread is the caller's and its case is open to them. */
  static async getMessages(req: Request, res: Response) {
    const user = sessionUser(req);
    const threadId = req.params.id as string;
    const messages = await store.getThreadMessages(threadId);
    await logAuditAction({
      userId: user.id, action: 'READ', caseId: res.locals.caseId as string, resourceType: 'chat_thread',
      resourceId: threadId, metadata: { messages: messages.length }, ipAddress: req.ip,
    });
    return AppResponse.ok(res, 'OK', { messages: await maskForCase(res.locals.caseId as string, messages) });
  }

  static async deleteThread(req: Request, res: Response) {
    const user = sessionUser(req);
    await eraseThread(req.params.id as string, user.id);
    return AppResponse.noContent(res);
  }

  static async addFact(req: Request, res: Response) {
    const user = sessionUser(req);
    const caseId = req.params.caseId as string;
    const fact = await store.addFact(caseId, user.id, FactSchema.parse(req.body));
    await logAuditAction({
      userId: user.id, action: 'WRITE', caseId, resourceType: 'case_fact', resourceId: fact.id,
      metadata: { operation: 'create' }, ipAddress: req.ip,
    });
    return AppResponse.created(res, 'Created', { fact });
  }

  static async updateFactStatus(req: Request, res: Response) {
    const user = sessionUser(req);
    const factId = req.params.id as string;
    const status = statusByAction[actionSchema.parse(req.params.action)];
    const caseId = await store.updateFactStatus(factId, user.id, status);
    await logAuditAction({
      userId: user.id, action: 'WRITE', caseId, resourceType: 'case_fact', resourceId: factId,
      metadata: { operation: 'status', status }, ipAddress: req.ip,
    });
    return AppResponse.ok(res, 'OK', { success: true });
  }

  static async getJournal(req: Request, res: Response) {
    const user = sessionUser(req);
    const caseId = req.params.caseId as string;
    const journal = await store.listJournal(caseId, 100);
    await logAuditAction({
      userId: user.id, action: 'READ', caseId, resourceType: 'case_journal', resourceId: caseId,
      metadata: { entries: journal.length }, ipAddress: req.ip,
    });
    return AppResponse.ok(res, 'OK', { journal: await maskForCase(caseId, journal) });
  }
}
