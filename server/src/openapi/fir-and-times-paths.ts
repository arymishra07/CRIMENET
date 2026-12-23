/** Typed paths for the FIR of a case and the time before an upload. */
import { z } from 'zod';
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import './setup.js';
import { chooseFirBody, firAnswerBody, firIntakeView, firOfCase } from '../evidence/fir.schemas.js';
import { explanationBody, timesView } from '../evidence/times/times.schemas.js';

const json = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });
const answer = <T extends z.ZodType>(description: string, data: T) => ({
  description, ...json(z.object({ success: z.boolean(), message: z.string(), data })),
});
const id = z.object({ id: z.string() });
const caseId = z.object({ caseId: z.string() });

export function registerFirAndTimesPaths(registry: OpenAPIRegistry): void {
  registry.registerPath({
    method: 'post',
    path: '/api/fir-intakes',
    description:
      'Takes in an FIR before its case is registered. It is hashed, scanned and recorded now, like any evidence. Only the officer who sent it can see it, and it can only become the FIR of the case that officer registers. Without a case it is removed after the time set in FIR_INTAKE_HOURS.',
    request: { body: { content: { 'multipart/form-data': { schema: z.object({ file: z.string().openapi({ format: 'binary' }) }) } } } },
    responses: { 201: answer('On record', firIntakeView) },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/fir-intakes',
    description: 'Your own FIR files that are still waiting for a case.',
    responses: { 200: answer('Waiting', z.object({ items: z.array(firIntakeView) })) },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/fir-intakes/{id}',
    description: 'One of them, with what was read from it for the form.',
    request: { params: id },
    responses: { 200: answer('The FIR', firIntakeView) },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/fir-intakes/{id}/pages/{page}',
    description: 'A page as a picture (PNG) with the viewer\'s name on it.',
    request: { params: z.object({ id: z.string(), page: z.string() }) },
    responses: { 200: { description: 'The picture', content: { 'image/png': { schema: z.string().openapi({ format: 'binary' }) } } } },
  });
  registry.registerPath({
    method: 'delete',
    path: '/api/fir-intakes/{id}',
    description: 'Takes an FIR back before a case was registered. The file is removed; its fingerprint and times stay as a receipt.',
    request: { params: id },
    responses: { 200: answer('Taken back', id) },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/cases/{caseId}/fir',
    description: 'The file that is the FIR of the case, other FIR files, and who chose what. A case without an FIR file is valid.',
    request: { params: caseId },
    responses: { 200: answer('The FIR of the case', firOfCase) },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/cases/{caseId}/fir',
    description: 'An officer chooses another FIR file of the case, with a reason. The earlier choice stays on record.',
    request: { params: caseId, body: json(chooseFirBody) },
    responses: { 201: answer('Chosen', firOfCase) },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/cases/{caseId}/fir/answers',
    description:
      'An officer says whether a file is the FIR of this case, an FIR of another matter, or not an FIR. An FIR of another matter is still an FIR and never proof. An answer given with the upload is on record too; where it and the paper do not agree, the next answer needs a reason. Every answer stays on record; 409 when another officer answered first, or when the file is the FIR of the case.',
    request: { params: caseId, body: json(firAnswerBody) },
    responses: { 201: answer('Recorded', firOfCase) },
  });
  registry.registerPath({
    method: 'get',
    path: '/api/evidence/{id}/times',
    description:
      'What the file says about its own time, what officers state about its collection, when this server received it, and what of the time between is not explained. It never says whether a file was changed before upload: the server cannot know.',
    request: { params: id },
    responses: { 200: answer('Times', timesView) },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/evidence/{id}/collection',
    description: 'Adds an officer\'s statement on when, by whom and from what the file was collected. The newest counts; earlier ones stay.',
    request: { params: id, body: json(z.object({ collectedAt: z.string().optional(), collectedBy: z.string().optional(), source: z.string().optional() })) },
    responses: { 201: answer('Recorded', timesView) },
  });
  registry.registerPath({
    method: 'post',
    path: '/api/evidence/{id}/time-explanations',
    description: 'Adds an explanation of everything that is open now.',
    request: { params: id, body: json(explanationBody) },
    responses: { 201: answer('Recorded', timesView) },
  });
}
