/** Typed OpenAPI paths for the optional second reader. */
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import './setup.js';
import { approvalBody, askBody, secondReaderViewSchema, statusSchema } from '../second-reader/second-reader.schemas.js';

export function registerSecondReaderPaths(registry: OpenAPIRegistry): void {
  const view = registry.register('SecondReaderView', secondReaderViewSchema);
  const status = registry.register('SecondReaderStatus', statusSchema);
  const answer = (description: string, data: z.ZodType) =>
    ({ description, content: { 'application/json': { schema: z.object({ success: z.boolean(), message: z.string(), data }) } } });
  const body = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ofFile = z.object({ id: z.string() });

  registry.registerPath({
    method: 'get', path: '/api/evidence/{id}/second-reader', request: { params: ofFile },
    responses: { 200: answer('What the second reader said about this file, beside our own reading. No parts: it is switched off', view) },
  });
  registry.registerPath({
    method: 'post', path: '/api/evidence/{id}/second-reader', request: { params: ofFile, body: body(askBody) },
    responses: {
      200: answer('The answer, or the stored one when this was asked before', view),
      403: { description: 'This case, its people or the settings do not allow anything to be sent, or there is no approval' },
      409: { description: 'There is nothing to ask at this place, or it is being read right now' },
      422: { description: 'The field covers too much of the page' },
      429: { description: 'The spending limit or the number of calls for this page or file is reached' },
      503: { description: 'No answer. This is an error and does not mean that nothing was found' },
    },
  });
  registry.registerPath({ method: 'get', path: '/api/second-reader', responses: { 200: answer('Settings, approval and spending of the month. The key is never shown', status) } });
  registry.registerPath({
    method: 'post', path: '/api/second-reader/approval', request: { body: body(approvalBody) },
    responses: { 201: answer('The approval is on record', status) },
  });
  registry.registerPath({
    method: 'post', path: '/api/second-reader/approval/withdraw',
    responses: { 200: answer('The approval was withdrawn', status), 409: { description: 'There is none to withdraw' } },
  });
}
