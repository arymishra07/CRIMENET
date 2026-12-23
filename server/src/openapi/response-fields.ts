/**
 * Response fields the web app reads. Only these are spelled out: the answers hold more, so every
 * object stays open. Bodies follow the AppResponse envelope.
 */
import { z } from 'zod';
import { howKeptSchema } from '../evidence/copies/how-kept.schemas.js';
import { whatFile } from '../evidence/fir.schemas.js';
import { signatureCheck } from '../evidence/signature-report.js';
import { uploadReceiptSchema } from '../uploads/upload.schemas.js';

const answer = (data: z.ZodType) => ({
  description: 'Success',
  content: { 'application/json': { schema: z.looseObject({ success: z.boolean(), message: z.string(), data }) } },
});

/** How a name was arrived at; null when it is not known or the person is protected. */
const identitySource = z.string().nullable();
const person = z.looseObject({ identitySource });
const items = z.array(person);

export const peopleListAnswer = answer(z.looseObject({ people: items }));
export const personProfileAnswer = answer(z.looseObject({ relationships: z.array(z.looseObject({ person })) }));
export const caseOverviewAnswer = answer(z.looseObject({ people: z.looseObject({ items }).nullable() }));
/** Person nodes carry `identitySource`; other kinds of node do not. */
export const linkChartAnswer = answer(
  z.looseObject({ nodes: z.array(z.looseObject({ identitySource: identitySource.optional() })) }),
);

export const evidenceUploadAnswer = answer(
  z.looseObject({
    results: z.array(
      z.looseObject({
        fileName: z.string(),
        evidenceFileId: z.string(),
        status: z.string(),
        sourceType: z.string().nullable(),
        /** The case already held this file, so nothing new was added. */
        duplicate: z.boolean(),
        suggestedSourceType: z.string().nullable(),
        /** One sentence, when the answer to "Is this an FIR?" is not what the case had on record. */
        firNote: z.string().nullable(),
      }),
    ),
    /** Given instead of `results` to an account that may only hand files in. */
    receipts: z.array(uploadReceiptSchema).optional(),
    errors: z.array(z.looseObject({ fileName: z.string().optional(), error: z.string() })).optional(),
  }),
);

const caseFiles = z.array(z.looseObject({ id: z.string(), what: whatFile }));
/** `items` is the evidence, the newest files only, of `total`. What is an FIR, or looks like one, is no evidence and stands in `firs`. */
export const evidenceListAnswer = answer(z.looseObject({ items: caseFiles, firs: caseFiles, total: z.number() }));

/** `ledgerEntryId`, `signatureCheck` and `howKept` are left out when the file is read under an access grant. */
export const evidenceDetailAnswer = answer(
  z.looseObject({
    evidence: z.looseObject({ what: whatFile.optional(), ledgerEntryId: z.string().nullable().optional() }),
    /** Null for a file that is not a PDF. */
    signatureCheck: signatureCheck.nullable().optional(),
    howKept: howKeptSchema.optional(),
    /** What was left out when the file was read, in sentences. Left out under an access grant, as is the next. */
    readingNotes: z.array(z.string()).optional(),
    /** The file is a PDF that opens only with a password. */
    needsPassword: z.boolean().optional(),
  }),
);
