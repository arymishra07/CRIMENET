/** Typed path for the checks of one file. */
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import './setup.js';
import { fileChecksQuery, fileChecksSchema } from '../evidence/checks/checks.schemas.js';

export function registerFileChecksPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get', path: '/api/cases/{caseId}/evidence/{evidenceFileId}/checks',
    description:
      'Every check of this file with its own result, the points on which two checks contradict each other, and one line by a fixed order. There is no score. A check that failed or did not finish is never given as "no problem". Nothing is checked by this call.',
    request: { params: z.object({ caseId: z.string(), evidenceFileId: z.string() }), query: fileChecksQuery },
    responses: {
      200: { description: 'The checks', content: { 'application/json': { schema: z.object({ success: z.boolean(), message: z.string(), data: fileChecksSchema }) } } },
      403: { description: 'You have no access to this case' },
      404: { description: 'The case has no such file' },
    },
  });
}
