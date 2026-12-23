import { eventType } from 'inngest';
import { z } from 'zod';

export const evidenceReceived = eventType('evidence.received', {
    schema: z.object({
        evidenceFileId: z.string(),
        caseId: z.string(),
        mimeType: z.string(),
        fileName: z.string(),
        origin: z.string().optional(),
        /** Set each time the file is queued. */
        runId: z.string(),
        // Support older properties optionally if needed, but the new intake passes the above
    }),
});

/** All parts of a large recording have arrived. */
export const recordingSent = eventType('recording.sent', {
    schema: z.object({ uploadId: z.string(), caseId: z.string(), runId: z.string() }),
});

/** The checks of one file, asked for by an officer. See evidence/start-checks.ts. */
export const checkRequested = eventType('evidence.check-requested', {
    schema: z.object({ evidenceFileId: z.string(), caseId: z.string(), mimeType: z.string() }),
});
