/** Typed paths for recordings. */
import { z } from 'zod';
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import './setup.js';
import { clockCorrectionBody, frameSearchAnswer, linkReviewBody, mediaView } from '../evidence/media/media.schemas.js';

const json = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });
const answer = <T extends z.ZodType>(description: string, data: T) => ({
  description, ...json(z.object({ success: z.boolean(), message: z.string(), data })),
});
const id = z.object({ id: z.string() });

export function registerMediaPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'get',
    path: '/api/evidence/{id}/media',
    description:
      'What was read from a recording, officers\' clock corrections, and links between pictures and video frames. Clocks are given as they stand in the file, unchecked. Nothing here says whether a recording is genuine or who is in it.',
    request: { params: id },
    responses: { 200: answer('Recording details', mediaView) },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/evidence/{id}/media/view',
    description:
      'A picture (PNG) with the viewer\'s name on it: the frame on show at `at` seconds, the frame with time stamp `pts`, or the overview when neither is given. X-Media-Seconds, X-Media-Pts, X-Media-Previous and X-Media-Next name the frame and its neighbours.',
    request: { params: id, query: z.object({ token: z.string(), at: z.string().optional(), pts: z.string().optional() }) },
    responses: { 200: { description: 'The picture', content: { 'image/png': { schema: z.string().openapi({ format: 'binary' }) } } } },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/evidence/{id}/media/playing-copy',
    description:
      'A copy of the recording that plays in a browser, made by this server and kept beside the original, for officers of the case. It answers byte ranges. It may be smaller than the original and is not the evidence. 404 with a reason when there is none.',
    request: { params: id },
    responses: {
      200: { description: 'The copy', content: { 'video/mp4': { schema: z.string().openapi({ format: 'binary' }) } } },
      206: { description: 'The part asked for', content: { 'video/mp4': { schema: z.string().openapi({ format: 'binary' }) } } },
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/evidence/{id}/media/clock-corrections',
    description: 'Adds an officer\'s statement about when the recording really starts. The clock in the file is kept as it is.',
    request: { params: id, body: json(clockCorrectionBody) },
    responses: { 201: answer('Recorded', z.object({ id: z.string() })) },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/evidence/{id}/media/frame-candidates',
    description: 'Looks for this picture in the videos of its case. What is found is a candidate until an officer decides.',
    request: { params: id, body: json(z.object({})) },
    responses: { 200: answer('What was compared', frameSearchAnswer) },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/evidence/media-links/{linkId}/review',
    description: 'An officer\'s decision on a candidate, with a reason. A later decision is added; the earlier one stays.',
    request: { params: z.object({ linkId: z.string() }), body: json(linkReviewBody) },
    responses: { 201: answer('Recorded', z.object({ decision: z.enum(['CONFIRMED', 'REJECTED']) })) },
  });
}
