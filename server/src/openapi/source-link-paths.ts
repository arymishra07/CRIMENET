/** Typed OpenAPI paths for links between the files of a case. */
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import './setup.js';
import { reviewBodySchema } from '../provenance/provenance.schemas.js';
import { sourceLinkBodySchema, sourceLinksSchema } from '../provenance/source-link.schemas.js';

function answer(description: string, data: z.ZodType) {
  const schema = z.object({ success: z.boolean(), message: z.string(), data });
  return { description, content: { 'application/json': { schema } } };
}
const body = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });

export function registerSourceLinkPaths(registry: OpenAPIRegistry): void {
  const params = z.object({ caseId: z.string() });
  const id = z.object({ id: z.string() });
  registry.registerPath({
    method: 'get', path: '/api/cases/{caseId}/source-links', request: { params },
    responses: { 200: answer('Links between files, with every decision about each', sourceLinksSchema) },
  });
  registry.registerPath({
    method: 'post', path: '/api/cases/{caseId}/source-links', request: { params, body: body(sourceLinkBodySchema) },
    responses: {
      200: answer('The link was listed already', id),
      201: answer('The new link, a candidate until it is accepted', id),
      404: { description: 'A file is not part of this case' },
      409: { description: 'A file has not passed a virus scan' },
    },
  });
  registry.registerPath({
    method: 'post', path: '/api/cases/{caseId}/source-links/{id}/reviews', request: { params: params.extend({ id: z.string() }), body: body(reviewBodySchema) },
    responses: {
      201: answer('The decision, added after the earlier ones', z.object({ id: z.string(), sequence: z.number() })),
      404: { description: 'The link is not part of this case' },
      409: { description: 'Decided by somebody else in the meantime' },
    },
  });
}
