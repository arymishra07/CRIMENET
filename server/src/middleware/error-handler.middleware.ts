import { logger } from '../utils/logger.js';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { flattenError, ZodError } from 'zod';
import { AppError } from '../types/app-error.js';
import { Prisma } from '../generated/prisma/client.js';
import { audit } from '../audit/audit.service.js';
import { isReadAction } from '../audit/read-actions.js';
import { recordDenial } from '../audit/denial.js';
import { denialContext, isAudited } from '../audit/denial-marks.js';

export function errorHandler(
    error: unknown,
    req: Request,
    res: Response,
    _next: NextFunction,
): void {
    const requestId = req.headers['x-request-id'] || 'unknown';

    const sendError = (statusCode: number, message: string, details?: any) => {
        // If we have an audit event pending on the request, log it as DENIED or ERROR
        const auditEvent = (req as any).auditEvent;
        const context = denialContext(error);
        // A refusal that has its own entry already is not written again.
        if (isAudited(error)) {
            // nothing to add
        } else if (auditEvent) {
            const outcome = (statusCode === 401 || statusCode === 403) ? ('DENIED' as const) : ('ERROR' as const);
            const isRead = isReadAction(auditEvent.action);
            
            const eventPayload = {
                action: auditEvent.action,
                actorType: 'USER' as any,
                outcome,
                userId: (req as any).session?.user?.id,
                caseId: auditEvent.caseId ?? context?.caseId,
                resourceType: auditEvent.resourceType,
                resourceId: auditEvent.resourceId,
                metadata: { error: message, details }
            };

            // The response does not wait for it; an entry that cannot be written is logged.
            const written = isRead ? audit.recordRead(eventPayload) : audit.record(eventPayload);
            written.catch((err) => logger.error(err, '[audit] A refused or failed request could not be recorded'));
        } else if (statusCode === 403) {
            void recordDenial(req, context);
        }

        res.status(statusCode).json({
            success: false,
            message,
            requestId,
            ...(details !== undefined && { details }),
        });
    };

    if (error instanceof AppError) {
        sendError(error.statusCode, error.message, error.details);
        return;
    }

    if (error instanceof ZodError) {
        sendError(400, 'Validation failed', flattenError(error).fieldErrors);
        return;
    }

    // The JSON body reader's own errors: a body that does not parse, or one over the size limit.
    const bodyError = error as { type?: unknown; status?: unknown } | null;
    if (typeof bodyError?.type === 'string' && bodyError.type.startsWith('entity.') && typeof bodyError.status === 'number'
        && bodyError.status >= 400 && bodyError.status < 500) {
        const message = bodyError.type === 'entity.parse.failed' ? 'The request body is not valid JSON'
            : bodyError.type === 'entity.too.large' ? 'The request body is too large'
            : 'The request body could not be read';
        sendError(bodyError.status, message);
        return;
    }

    if (error instanceof multer.MulterError) {
        sendError(400, error.message);
        return;
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
        if (error.code === 'P2002') {
            sendError(409, 'Conflict: Unique constraint failed');
            return;
        }
        if (error.code === 'P2025') {
            sendError(404, 'Not found: Record does not exist');
            return;
        }
        if (error.code === 'P2003') {
            sendError(409, 'Conflict: Foreign key constraint failed');
            return;
        }
    }

    logger.error(error, `[errorHandler][${requestId}] Unhandled error:`);
    sendError(500, 'Internal server error');
}
