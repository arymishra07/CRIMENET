/** Typed OpenAPI paths for reading and rehearsing court erasures. */
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import './setup.js';
import { closeBody, erasureReceiptSchema, erasureSummarySchema, erasureViewSchema, finishBody, inventoryBody, rehearsalBody } from '../ops/erasure/erasure.schemas.js';

function answer(description: string, data: z.ZodType) {
  const schema = z.object({ success: z.boolean(), message: z.string(), data });
  return { description, content: { 'application/json': { schema } } };
}

export function registerErasurePaths(registry: OpenAPIRegistry): void {
  const params = z.object({ id: z.string() });
  registry.registerPath({ method: 'get', path: '/api/erasure', responses: { 200: answer('The newest 200 requests the caller may read', z.array(erasureSummarySchema)) } });
  registry.registerPath({ method: 'get', path: '/api/erasure/{id}', request: { params }, responses: { 200: answer('The request, its inventory and the progress of its rehearsal', erasureViewSchema) } });
  registry.registerPath({ method: 'get', path: '/api/erasure/{id}/receipt', request: { params }, responses: { 200: answer('A receipt without anything about the case', erasureReceiptSchema) } });
  const steps: Array<[string, z.ZodType, string]> = [
    ['refuse', closeBody, 'Refused. The request is kept'],
    ['withdraw', closeBody, 'Withdrawn. The request is kept'],
    ['inventory', inventoryBody, 'Counted. Nothing is changed'],
    ['rehearse', rehearsalBody, 'Rehearsed on simulated stores, as far as it got. Nothing is deleted'],
    ['finish', finishBody, 'Every place is accounted for. Nothing is deleted'],
  ];
  for (const [step, schema, description] of steps) {
    registry.registerPath({
      method: 'post', path: `/api/erasure/{id}/${step}`,
      request: { params, body: { content: { 'application/json': { schema } } } },
      responses: { 200: answer(description, erasureViewSchema), 409: { description: 'Not possible in this state, changed in the meantime, or under legal hold' } },
    });
  }
}
