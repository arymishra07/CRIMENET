/** Typed OpenAPI paths for exact comparisons of amounts. */
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import './setup.js';
import { authorityBodySchema, authoritySchema, comparisonBodySchema } from '../finance/finance.schemas.js';
import { findingSchema } from '../provenance/provenance.schemas.js';

function answer(description: string, data: z.ZodType) {
  const schema = z.object({ success: z.boolean(), message: z.string(), data });
  return { description, content: { 'application/json': { schema } } };
}
const body = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });

export function registerFinancePaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post', path: '/api/cases/{caseId}/financial-comparisons',
    request: { params: z.object({ caseId: z.string() }), body: body(comparisonBodySchema) },
    responses: {
      200: answer('The result that is already there: nothing it rests on has changed', findingSchema),
      201: answer('The result, with its sources, calculation and reasons', findingSchema),
      404: { description: 'A file is not part of this case' },
      409: { description: 'A file is locked or not read yet, or a newer comparison has finished in the meantime' },
      422: { description: 'Amounts cannot be read from this kind of file' },
      503: { description: 'The comparison broke off. It is recorded as an error, not as a result' },
    },
  });
  registry.registerPath({
    method: 'post', path: '/api/cases/{caseId}/evidence/{evidenceFileId}/authority',
    request: { params: z.object({ caseId: z.string(), evidenceFileId: z.string() }), body: body(authorityBodySchema) },
    responses: { 201: answer('What is on record about who sent this file', authoritySchema), 404: { description: 'The file is not part of this case' } },
  });
}
