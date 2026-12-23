/**
 * The address a request came from, for the sign-in library. The library reads it from a header, and
 * by default from one that anybody can send. This header is ours: what the caller put in it is
 * written over with the address that the TRUST_PROXY setting gives.
 */
import type { NextFunction, Request, Response } from 'express';

export const CLIENT_ADDRESS_HEADER = 'x-crimenet-client-address';

export function setClientAddress(req: Request, _res: Response, next: NextFunction): void {
  req.headers[CLIENT_ADDRESS_HEADER] = req.ip ?? '';
  next();
}
