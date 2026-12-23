import { randomUUID } from 'node:crypto';
import type { Readable } from 'node:stream';
import busboy from 'busboy';
import type { Request, Response } from 'express';
import { z } from 'zod';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';
import { logAuditAction } from '../audit/audit.service.js';
import { authoriseCase } from '../auth/case-guard.js';
import { requireCaseAccess } from '../auth/case-access.service.js';
import { assertMayStill, assertNotOwnWork } from '../auth/own-work.js';
import { hasPermission, type Role } from '../auth/policy/index.js';
import { claimPending, findPending, listPending, savePending } from '../nl-query/pending-changes.js';
import { sessionUser, type SessionUser } from '../auth/session-user.js';
import { assertThreadOwner, findStoredThread, type ThreadOwner } from '../auth/thread-guard.js';
import { agenticRagApp, executeAgenticNlQuery, submitChatQuery, resumeChatQuery } from '../rag/workflow.js';
import { ingest } from '../evidence/evidence-intake.service.js';
import { maskForCase } from '../sensitive/protected-text.js';
import { readForm } from '../uploads/read-form.js';

const caseIdSchema = z.string().trim().min(1).max(100);
const questionSchema = z.string().trim().min(1).max(4000);
const threadIdSchema = z.string().trim().min(1).max(100);

/** Who was meant, once the officer has been asked. A form field holds the ids with commas between. */
const personIdsSchema = z.preprocess(
  (value) => (typeof value === 'string' ? value.split(',').filter(Boolean) : value),
  z.array(z.string().trim().min(1).max(100)).max(10).default([]),
);
const querySchema = z.object({ caseId: caseIdSchema, question: questionSchema, personIds: personIdsSchema });
const chatSchema = querySchema.extend({ threadId: threadIdSchema.optional() });
const resumeSchema = z.object({ decision: z.enum(['approve', 'reject']) });

export async function handleNlQuery(req: Request, res: Response): Promise<void> {
  const user = sessionUser(req);
  const { caseId, question, personIds } = querySchema.parse(req.body ?? {});
  await authoriseCase(user, caseId, 'read');

  const result = await executeAgenticNlQuery(
    caseId, user.id, question, await mayOnCase(user, caseId, 'proposeWrite'), personIds,
  );

  await logAuditAction({
    userId: user.id,
    action: 'NL_QUERY',
    caseId,
    resourceType: 'case',
    resourceId: caseId,
    metadata: { question, mode: result.mode, ragGrade: result.ragGrade, ragContextUsed: result.ragContextUsed },
    ipAddress: req.ip,
  });
  AppResponse.ok(res, 'Natural language query executed.', await maskForCase(caseId, result));
}

/** The graph state saved under a thread id, if any. */
async function pausedState(threadId: string) {
  const snapshot = await agenticRagApp.getState({ configurable: { thread_id: threadId } });
  const values: ThreadOwner = snapshot.values ?? {};
  return { owner: values, waiting: (snapshot.next?.length ?? 0) > 0 };
}

async function assertUsableThread(threadId: string, userId: string, caseId: string): Promise<void> {
  const [stored, paused] = await Promise.all([findStoredThread(threadId), pausedState(threadId)]);
  assertThreadOwner([stored, paused.owner], userId, caseId);
  // A new question on a paused conversation would silently drop the change being decided.
  if (paused.waiting) throw AppError.conflict(409, 'This conversation is waiting for a decision. Start a new one.');
}

/** The role must grant the action, and the case must be one the user may do it on. */
async function mayOnCase(user: SessionUser, caseId: string, action: 'proposeWrite' | 'approveWrite'): Promise<boolean> {
  if (!hasPermission(user.role as Role, 'graph', action)) return false;
  try {
    await requireCaseAccess(user, caseId, action);
    return true;
  } catch (error) {
    if (error instanceof AppError && error.statusCode === 403) return false;
    throw error;
  }
}

interface ChatForm {
  fields: Record<string, string>;
  evidenceFileId?: string;
}

/**
 * Reads the multipart body. `storeFile` authorises before it reads the stream; whatever it
 * throws rejects the request with the stream drained and nothing stored.
 */
function readChatForm(
  req: Request,
  storeFile: (fields: Record<string, string>, stream: Readable, info: busboy.FileInfo) => Promise<string>,
): Promise<ChatForm> {
  let parser: busboy.Busboy;
  try {
    parser = busboy({ headers: req.headers, limits: { files: 1 }, defParamCharset: 'utf8' });
  } catch {
    throw AppError.badRequest(400, 'A multipart form is required');
  }

  return new Promise((resolve, reject) => {
    const fields: Record<string, string> = {};
    let stored: Promise<string> | undefined;

    parser.on('field', (name, value) => {
      fields[name] = value;
    });
    parser.on('file', (_name, stream, info) => {
      stored = storeFile(fields, stream, info).catch((error: unknown) => {
        stream.resume();
        throw error;
      });
      stored.catch(reject);
    });
    readForm(req, parser).then(async () => resolve({ fields, evidenceFileId: await stored })).catch(reject);
  });
}

async function storeAttachment(
  user: SessionUser,
  fields: Record<string, string>,
  stream: Readable,
  info: busboy.FileInfo,
): Promise<string> {
  const target = caseIdSchema.safeParse(fields.caseId);
  if (!target.success) throw AppError.badRequest(400, 'caseId field must precede file');
  await authoriseCase(user, target.data, 'upload');
  if (!info.filename) throw AppError.badRequest(400, 'The file has no name');
  if (fields.threadId) await assertUsableThread(fields.threadId, user.id, target.data);

  const evidence = await ingest({
    user,
    caseId: target.data,
    stream,
    fileName: info.filename,
    declaredMime: info.mimeType,
    origin: 'CHAT',
  });
  return evidence.id;
}

export async function handleChatQuery(req: Request, res: Response): Promise<void> {
  const user = sessionUser(req);
  const { fields, evidenceFileId } = await readChatForm(req, (form, stream, info) =>
    storeAttachment(user, form, stream, info),
  );
  const { caseId, question, threadId, personIds } = chatSchema.parse(fields);
  await authoriseCase(user, caseId, 'read');
  if (threadId) await assertUsableThread(threadId, user.id, caseId);
  const actualThreadId = threadId ?? randomUUID();

  // An attached file goes through evidence intake; it does not propose a graph write.
  const proposals = (await mayOnCase(user, caseId, 'proposeWrite')) ? ('save' as const) : ('none' as const);
  const result = await submitChatQuery(caseId, user.id, question, actualThreadId, { proposals, chosenPersonIds: personIds });
  await logAuditAction({
    userId: user.id,
    action: 'NL_QUERY',
    caseId,
    resourceType: 'case',
    resourceId: caseId,
    metadata: { question, mode: 'mode' in result ? result.mode : 'llm', threadId: actualThreadId, isChat: true, fileAttached: !!evidenceFileId },
    ipAddress: req.ip,
  });

  if ('pendingApproval' in result) {
    AppResponse.ok(res, 'Query requires human approval.', {
      ...(await maskForCase(caseId, result)),
      // The officer who asked never approves the change themselves.
      canApprove: false,
    });
    return;
  }
  AppResponse.ok(res, 'Chat query executed.', await maskForCase(caseId, result));
}

export async function handleResumeQuery(req: Request, res: Response): Promise<void> {
  const user = sessionUser(req);
  const threadId = threadIdSchema.parse(req.params.threadId);
  const { decision } = resumeSchema.parse(req.body ?? {});

  const { owner, waiting } = await pausedState(threadId);
  if (!waiting) throw AppError.badRequest(400, 'Thread is not waiting for approval or does not exist.');
  // A paused write with no recorded owner or case cannot be authorised, so nobody resumes it.
  if (!owner.userId || !owner.caseId) {
    throw AppError.forbidden(403, 'This thread has no recorded owner and case.');
  }
  // The officer who asked need not be the one who decides; the right is checked on the case
  // the write will land in.
  await authoriseCase(user, owner.caseId, 'approveWrite');

  const pending = await findPending(threadId);
  // Refusing one's own proposal takes it back. Only the approval is somebody else's.
  if (decision === 'approve') {
    assertNotOwnWork(user.id, [owner.userId, pending?.change.requestedById], 'You proposed this change, so somebody else has to approve it.');
  }
  await assertMayStill(prisma, user.id, 'graph', 'approveWrite');
  if (pending && !(await claimPending(threadId))) throw AppError.conflict(409, 'Somebody else has just decided this change.');
  const result = await resumeChatQuery(threadId, decision, user.id).catch(async (error: unknown) => {
    // A try that broke off is not a decision: it waits again. A refusal says that nothing was waiting.
    if (pending && !(error instanceof AppError)) await savePending(threadId, pending.caseId, pending.change);
    throw error;
  });
  await logAuditAction({
    userId: user.id,
    action: 'GRAPH_WRITE',
    caseId: owner.caseId,
    resourceType: 'case',
    resourceId: owner.caseId,
    metadata: {
      threadId,
      decision,
      requestedById: owner.userId,
      ...(pending ? { proposal: pending.change.proposal as object } : {}),
    },
    ipAddress: req.ip,
  });

  AppResponse.ok(res, 'Decision recorded.', await maskForCase(owner.caseId, result));
}

export async function handleListChanges(req: Request, res: Response): Promise<void> {
  const changes = await listPending(sessionUser(req));
  const masked = await Promise.all(changes.map((change) => maskForCase(change.caseId, change)));
  AppResponse.ok(res, 'Changes waiting for a decision.', masked);
}
