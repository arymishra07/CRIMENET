/** Typed paths of the mark that protects a person in a case, and of the opening of a hidden name. */
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import './setup.js';
import { protectionBodySchema, protectionViewSchema, unmaskBodySchema } from '../sensitive/protection.schemas.js';

const json = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });
const answer = (description: string) => ({
  description, ...json(z.object({ success: z.boolean(), message: z.string(), data: protectionViewSchema })),
});
/** The entry of the person in the case, as `key` in the lists of people. */
const link = z.object({ linkId: z.string() });

export function registerPersonProtectionPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get', path: '/api/people/links/{linkId}/protection', request: { params: link },
    responses: { 200: answer('What protects this person in this case, and every step that led there'), 404: { description: 'No such entry' } },
  });
  registry.registerPath({
    method: 'post', path: '/api/people/links/{linkId}/protection', request: { params: link, body: json(protectionBodySchema) },
    responses: {
      200: answer('What stands now'),
      400: { description: 'A reason is missing' },
      403: { description: 'Taking protection away needs the right to see protected names and a fresh code' },
      409: { description: 'Somebody else has decided in the meantime' },
    },
  });
  registry.registerPath({
    method: 'post', path: '/api/unmask', description: 'Opens one hidden name with a reason, for this officer until they sign out.',
    request: { body: json(unmaskBodySchema) },
    responses: {
      200: { description: 'The name is shown from now on', ...json(z.looseObject({ success: z.boolean(), message: z.string() })) },
      403: { description: 'The right to see protected names or a fresh code is missing' },
      404: { description: 'No such entry' },
    },
  });
}
