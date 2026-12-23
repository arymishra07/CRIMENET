/** Typed OpenAPI paths for corrections and for the second officer. */
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import './setup.js';
import { correctionBodySchema, correctionMadeSchema, secondReviewBodySchema, withdrawBodySchema } from '../provenance/correction.schemas.js';
import { contestBodySchema, contestMadeSchema, contestSchema, correctionListSchema } from '../provenance/contest.schemas.js';
import { findingSchema } from '../provenance/provenance.schemas.js';

function answer(description: string, data: z.ZodType) {
  const schema = z.object({ success: z.boolean(), message: z.string(), data });
  return { description, content: { 'application/json': { schema } } };
}
const body = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });

export function registerCorrectionPaths(registry: OpenAPIRegistry): void {
  const idParams = z.object({ id: z.string() });
  registry.registerPath({
    method: 'get', path: '/api/cases/{caseId}/corrections', request: { params: z.object({ caseId: z.string() }) },
    responses: { 200: answer('Corrections of the case, and what waits for a second officer', correctionListSchema) },
  });
  registry.registerPath({
    method: 'post', path: '/api/claims/{id}/corrections', request: { params: idParams, body: body(correctionBodySchema) },
    responses: {
      201: answer('The correction beside the reading, compared with the page. The checks have run again', correctionMadeSchema),
      400: { description: 'The value cannot be read, is the one that was read, or the page does not exist' },
      409: { description: 'Corrected by somebody else, or read again, in the meantime' },
      422: { description: 'Not a value that was read from a paper' },
    },
  });
  registry.registerPath({
    method: 'post', path: '/api/corrections/{id}/withdraw', request: { params: idParams, body: body(withdrawBodySchema) },
    responses: { 201: answer('Taken back by its author. The checks have run again without it', correctionMadeSchema), 409: { description: 'Taken back or replaced already' } },
  });
  const second = { 403: { description: 'The author cannot answer' }, 409: { description: 'Nothing waits here: not needed, answered, or followed by something newer' } };
  registry.registerPath({
    method: 'post', path: '/api/corrections/{id}/second-review', request: { params: idParams, body: body(secondReviewBodySchema) },
    responses: { 201: answer('The answer of the second officer', correctionMadeSchema), ...second },
  });
  registry.registerPath({
    method: 'post', path: '/api/findings/{id}/contests', request: { params: idParams, body: body(contestBodySchema) },
    responses: {
      200: answer('This basis was checked on this result before. The answer from then', contestMadeSchema),
      201: answer('The view of the officer, and what the check answers. The result itself stays as it is', contestMadeSchema),
      400: { description: 'The basis is not complete, or the result says this already' },
      404: { description: 'The result, or the file named, is not part of the case' },
      409: { description: 'Contested by somebody else in the meantime, or the result was replaced' },
      422: { description: 'The file named is the FIR, or this kind of result cannot be contested here' },
    },
  });
  registry.registerPath({
    method: 'post', path: '/api/contests/{id}/second-review', request: { params: idParams, body: body(secondReviewBodySchema) },
    responses: { 201: answer('The answer of the second officer', contestSchema), ...second },
  });
  registry.registerPath({
    method: 'post', path: '/api/reviews/{id}/second-review', request: { params: idParams, body: body(secondReviewBodySchema) },
    responses: { 201: answer('The result with the answer to the decision', findingSchema), ...second },
  });
}
