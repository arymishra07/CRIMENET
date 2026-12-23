import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { AppError } from '../types/app-error.js';
import { getSecret } from './key-management.client.js';

/**
 * Simulates an mTLS/reverse-proxy gateway check for external integration feeds (CDR, Bank).
 */
export function requireGatewayToken(req: Request, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next(AppError.unauthorized(401, 'Gateway authentication required'));
  }

  const token = authHeader.split(' ')[1] || '';
  const expectedToken = getSecret('GATEWAY_SECRET_TOKEN');

  const tokenBuffer = Buffer.from(token, 'utf-8');
  const expectedBuffer = Buffer.from(expectedToken, 'utf-8');

  // Compare lengths first to avoid throwing in timingSafeEqual, returning the
  // exact same 403 error without leaking whether the length or value was wrong.
  if (tokenBuffer.length !== expectedBuffer.length) {
    return next(AppError.forbidden(403, 'Invalid gateway token'));
  }

  // Use constant-time comparison to prevent timing side channels
  if (!crypto.timingSafeEqual(tokenBuffer, expectedBuffer)) {
    return next(AppError.forbidden(403, 'Invalid gateway token'));
  }

  next();
}
