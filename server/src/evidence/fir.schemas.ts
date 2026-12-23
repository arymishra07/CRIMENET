/** What the web app sends and gets about the FIR of a case, and about one given before its case. */
import { z } from 'zod';
import { EvidenceSourceType, FirAnswerKind } from '../generated/prisma/client.js';
import { SCAN_STATES } from './scan-state.js';

const scanState = z.enum(SCAN_STATES);
const firQuestion = z.enum(['LOOKS_LIKE_FIR', 'NOT_RECOGNISED', 'NOT_CHECKED', 'NOT_ASKED']);

/** What a file is in its case, as evidence/what-file-is.ts decides it. */
export const whatFile = z.object({
  kind: z.enum(['FIR', 'FIR_SUSPECTED', 'EVIDENCE']), checked: z.boolean(), mayProve: z.boolean(), question: firQuestion.nullable(), note: z.string().nullable(),
});

const firFile = z.object({
  id: z.string(), fileName: z.string(), uploadedAt: z.string(), uploadedBy: z.string().nullable(),
  /** It was given on the new-case screen, before the case was registered. */
  beforeCase: z.boolean(),
  scanState, locked: z.boolean(),
  /** What an officer still has to say about it. DISAGREES: the newest answer and the paper, or the record, say different things. */
  question: z.enum([...firQuestion.options, 'DISAGREES']).nullable(),
  /** One sentence: why it is no proof, or that it was not checked. */
  note: z.string().nullable(),
  /** An officer said that it is the FIR of another matter. */
  ofOtherMatter: z.boolean(),
  /** Newest first. */
  answers: z.array(z.object({ number: z.number(), answer: z.enum(FirAnswerKind), atUpload: z.boolean(), reason: z.string().nullable(), by: z.string().nullable(), at: z.string() })),
});

export const firOfCase = z.object({
  /** Null: no FIR file is on record. The case is valid all the same. */
  current: firFile.nullable(),
  others: z.array(firFile),
  /** Not known as an FIR. With a `question`, an officer has to say what it is before it can be used as proof; without one, that was said, for most files at upload. */
  asked: z.array(firFile),
  /** Newest first. The first FIR of a case was not chosen by anybody, so it has no reason. */
  choices: z.array(z.object({ number: z.number(), evidenceFileId: z.string(), reason: z.string().nullable(), by: z.string().nullable(), at: z.string() })),
});
export type FirOfCase = z.infer<typeof firOfCase>;

export const chooseFirBody = z.object({ evidenceFileId: z.string().min(1).max(100), reason: z.string().trim().min(5, 'Give a reason').max(1000) });

export const firAnswerBody = z.object({
  evidenceFileId: z.string().min(1).max(100),
  /** The FIR of this case, an FIR of another matter, or not an FIR. */
  answer: z.enum(FirAnswerKind),
  reason: z.string().trim().max(1000).optional().transform((text) => text || undefined),
  /** Only with NOT_FIR, for a file that was given as an FIR: what it is instead. */
  sourceType: z.enum(EvidenceSourceType).exclude(['FIR']).optional(),
  /** How many answers about this file the officer had read. */
  answersSeen: z.number().int().min(0),
}).refine((body) => body.answer !== 'NOT_FIR' || (body.reason?.length ?? 0) >= 5, 'Say why this is not an FIR');
export type FirAnswerBody = z.infer<typeof firAnswerBody>;

export const firIntakeView = z.object({
  /** Becomes the id of the evidence file. */
  id: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  sizeBytes: z.number(),
  sha256: z.string(),
  uploadedAt: z.string(),
  /** Without a case by then, the file is removed. */
  expiresAt: z.string(),
  scanState, locked: z.boolean(),
  /** LOCKED: not read, because no virus scan has cleared it. */
  readState: z.enum(['WAITING', 'READ', 'ERROR', 'LOCKED']),
  readError: z.string().nullable(),
  /** The same comparison and draft as for a stored file. Null when it is no form this server knows. */
  textCheck: z.any().nullable(),
});
export type FirIntakeView = z.infer<typeof firIntakeView>;
