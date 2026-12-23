/** Typed OpenAPI paths for changes made without the application. */
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import './setup.js';
import { lookBody, outsideReportSchema, outsideSummarySchema, recordingStateSchema } from '../direct-access/direct-access.schemas.js';

function answer(description: string, data: z.ZodType) {
  const schema = z.object({ success: z.boolean(), message: z.string(), data });
  return { description, content: { 'application/json': { schema } } };
}

export function registerDirectAccessPaths(registry: OpenAPIRegistry): void {
  const params = z.object({ id: z.string() });
  registry.registerPath({ method: 'get', path: '/api/direct-access/state', responses: { 200: answer('Whether direct changes to files and database rows are recorded right now', recordingStateSchema) } });
  registry.registerPath({
    method: 'get', path: '/api/direct-access/changes', request: { query: z.object({ state: z.enum(['OPEN', 'CLOSED']).optional(), evidenceFileId: z.string().optional(), caseId: z.string().optional() }) },
    responses: { 200: answer('The newest 200 changes the caller may see', z.array(outsideSummarySchema)) },
  });
  registry.registerPath({ method: 'get', path: '/api/direct-access/changes/{id}', request: { params }, responses: { 200: answer('What changed, when, and which accounts are recorded for it', outsideReportSchema) } });
  registry.registerPath({
    method: 'post', path: '/api/direct-access/changes/{id}/look', request: { params, body: { content: { 'application/json': { schema: lookBody } } } },
    responses: { 200: answer('Written down. Closed once both have looked and the file is right', outsideReportSchema), 403: { description: 'Not the administrator or the officer in charge, or both looks by one person' }, 409: { description: 'Closed, or something new was found in the meantime' } },
  });
}
