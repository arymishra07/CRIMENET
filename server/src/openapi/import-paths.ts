/** The paths that take the rows of a table into a case, and the one that opens a PDF with its password. */
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { tableChoices, unlockBodySchema } from '../validations/import.validation.js';

/** What both steps take. The full rules are in import.validation.ts. */
const importBody = tableChoices.extend({
  sourceType: z.enum(['CDR', 'BANK_STATEMENT']).optional(),
  mapping: z.record(z.string(), z.string()).optional(),
  country: z.string().optional(),
});

export function registerImportPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: '/api/evidence/{id}/unlock',
    description: 'Opens a PDF that is locked with a password and has it read. The password is not kept.',
    request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: unlockBodySchema } } } },
    responses: {
      202: { description: 'The file was opened and is being read', content: { 'application/json': { schema: z.object({ success: z.boolean(), data: z.object({ evidenceId: z.string() }) }) } } },
      422: { description: 'The password does not open the file' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/api/evidence/{id}/import/preview',
    description: 'What an import would do. Nothing is stored.',
    request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: importBody } } } },
    responses: {
      201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
    }
  });

  registry.registerPath({
    method: 'post',
    path: '/api/evidence/{id}/import/commit',
    description: 'Takes the rows of one sheet into the case. Rows that are on record already are left out.',
    request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: importBody.extend({
      holderAccountId: z.string().optional(),
      holderAccount: z.object({ accountNumber: z.string(), ifsc: z.string(), bankName: z.string(), holderName: z.string().optional() }).optional(),
    }) } } } },
    responses: {
      201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
    }
  });
}
