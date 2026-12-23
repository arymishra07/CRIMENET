import { z } from 'zod';

/** A record id. The database decides its shape; sample and imported rows are not all cuids. */
export const entityId = z.string().min(1).max(64);
