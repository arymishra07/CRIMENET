/** Typed OpenAPI paths for claims, findings and the decisions on them. */
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import './setup.js';
import {
  claimPageSchema, claimSchema, findingPageSchema, findingSchema, listClaimsQuerySchema, listFindingsQuerySchema, reviewBodySchema,
} from '../provenance/provenance.schemas.js';

function answer(description: string, data: z.ZodType) {
  const schema = z.object({ success: z.boolean(), message: z.string(), data });
  return { description, content: { 'application/json': { schema } } };
}

export function registerProvenancePaths(registry: OpenAPIRegistry): void {
  const caseParams = z.object({ caseId: z.string() });
  const idParams = z.object({ id: z.string() });
  const recorded = answer('The decision, added after the earlier ones', z.object({ id: z.string(), sequence: z.number() }));
  const reviewBody = { content: { 'application/json': { schema: reviewBodySchema } } };

  registry.registerPath({
    method: 'get', path: '/api/cases/{caseId}/claims',
    request: { params: caseParams, query: listClaimsQuerySchema },
    responses: { 200: answer('Claims with the places they were read from', claimPageSchema) },
  });
  registry.registerPath({
    method: 'get', path: '/api/cases/{caseId}/findings',
    request: { params: caseParams, query: listFindingsQuerySchema },
    responses: { 200: answer('Findings with their sources, and checks that broke off', findingPageSchema) },
  });
  registry.registerPath({
    method: 'get', path: '/api/claims/{id}', request: { params: idParams }, responses: { 200: answer('One claim', claimSchema) },
  });
  registry.registerPath({
    method: 'get', path: '/api/findings/{id}', request: { params: idParams }, responses: { 200: answer('One finding', findingSchema) },
  });
  for (const path of ['/api/claims/{id}/reviews', '/api/findings/{id}/reviews']) {
    registry.registerPath({
      method: 'post', path, request: { params: idParams, body: reviewBody },
      responses: { 201: recorded, 409: { description: 'Replaced by a newer check, or decided by somebody else in the meantime' } },
    });
  }
}
