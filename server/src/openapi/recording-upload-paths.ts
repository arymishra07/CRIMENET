/** Typed paths for large recordings that arrive in parts. */
import { z } from 'zod';
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import './setup.js';
import { sha256Hex, startUploadBody, uploadDetail, uploadList, uploadView } from '../evidence/recording-upload/recording-upload.schemas.js';

const json = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });
const answer = <T extends z.ZodType>(description: string, data: T) => ({
  description, ...json(z.object({ success: z.boolean(), message: z.string(), data })),
});
const ofCase = z.object({ caseId: z.string() });
const ofUpload = z.object({ uploadId: z.string() });

export function registerRecordingUploadPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: '/api/evidence/cases/{caseId}/uploads',
    description:
      'Starts the upload of a video or sound recording in parts. The answer says how long each part is; the last one is what is left. Nothing is evidence before the upload is finished and checked.',
    request: { params: ofCase, body: json(startUploadBody) },
    responses: {
      201: answer('Started', uploadView),
      409: { description: 'Too many unfinished uploads of this officer or this case' },
      413: { description: 'Larger than a recording may be' },
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/evidence/cases/{caseId}/uploads',
    description: 'The caller\'s own uploads in parts for this case: unfinished ones, and those that ended in the last day.',
    request: { params: ofCase },
    responses: { 200: answer('Uploads and size limits', uploadList) },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/evidence/uploads/{uploadId}',
    description: 'One upload with the parts that have arrived. Before going on, compare their SHA-256 with the file, or two files could be mixed.',
    request: { params: ofUpload },
    responses: { 200: answer('The upload', uploadDetail) },
  });
  registry.registerPath({
    method: 'put',
    path: '/api/evidence/uploads/{uploadId}/parts/{number}',
    description: 'One part, in any order, with its SHA-256. A part that is here already is not written again.',
    request: {
      params: ofUpload.extend({ number: z.string() }),
      headers: z.object({ 'x-part-sha256': sha256Hex }),
      body: { content: { 'application/octet-stream': { schema: z.string().openapi({ format: 'binary' }) } } },
    },
    responses: {
      200: answer('Received', z.object({ number: z.number(), again: z.boolean() })),
      400: { description: 'Not whole, of the wrong length, or not what its SHA-256 says' },
      409: { description: 'The upload has ended, or this part belongs to another file' },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/evidence/uploads/{uploadId}/finish',
    description: 'All parts are sent. The stored file is then read and checked; until the state is RECORDED it is not evidence.',
    request: { params: ofUpload, body: json(z.object({})) },
    responses: { 202: answer('Being checked', uploadView), 409: { description: 'Parts are missing, or the upload has ended' } },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/evidence/uploads/{uploadId}/cancel',
    description: 'Ends an unfinished upload and removes its parts from the file store.',
    request: { params: ofUpload, body: json(z.object({})) },
    responses: { 200: answer('Cancelled', uploadView) },
  });
}
