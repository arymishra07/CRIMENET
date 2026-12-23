/** Typed paths of the designations added with D-121, and of who could approve something. */
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import './setup.js';
import { caseReleases, releaseBody, releasedPackage, withdrawReleaseBody } from '../case-export/release.schemas.js';
import { opinionBody, opinionView } from '../evidence/opinions/opinion.schemas.js';
import { appointmentBody, appointmentRoleBody, appointments, demandBody, reasonBody, signInAccount, stationLogEntry, stationLogQuery } from '../station/station.schemas.js';
import { uploadCaseSchema, uploadReceiptSchema } from '../uploads/upload.schemas.js';

const json = <T extends z.ZodType>(schema: T) => ({ content: { 'application/json': { schema } } });
const answer = <T extends z.ZodType>(description: string, data: T) => ({
  description, ...json(z.object({ success: z.boolean(), message: z.string(), data })),
});
const id = z.object({ id: z.string() });
const made = z.object({ id: z.string() });
const NOTHING = z.null();

export function registerDesignationPaths(registry: OpenAPIRegistry): void {
  // Upload only
  registry.registerPath({
    method: 'get', path: '/api/uploads/cases', description: 'Upload only: the numbers of the cases you may hand files in for.',
    responses: { 200: answer('Your cases', z.array(uploadCaseSchema)) },
  });
  registry.registerPath({
    method: 'get', path: '/api/uploads/receipts', description: 'Upload only: receipts of your own uploads. The files themselves cannot be opened.',
    responses: { 200: answer('Your receipts, newest first', z.array(uploadReceiptSchema)) },
  });

  // Analyst and forensic expert
  registry.registerPath({
    method: 'post', path: '/api/evidence/{id}/checks', description: 'Compares the file with the others of the case again, and reads the times it carries. Decides nothing.',
    request: { params: id }, responses: { 202: answer('Started', z.object({ evidenceId: z.string() })), 409: { description: 'The file may not be opened' } },
  });
  registry.registerPath({
    method: 'get', path: '/api/evidence/{id}/opinions', request: { params: id },
    responses: { 200: answer('Opinions of forensic experts, newest first', z.array(opinionView)) },
  });
  registry.registerPath({
    method: 'post', path: '/api/evidence/{id}/opinions', description: 'Forensic expert: an opinion on the file. It stays, and it changes no result.',
    request: { params: id, body: json(opinionBody) }, responses: { 201: answer('All opinions on the file', z.array(opinionView)) },
  });

  // Who could approve
  registry.registerPath({
    method: 'get', path: '/api/cases/{caseId}/approvers', description: 'Who could approve something you ask for in this case. Empty: somebody has to be appointed.',
    request: { params: z.object({ caseId: z.string() }) },
    responses: { 200: answer('Without yourself', z.array(z.object({ name: z.string(), role: z.string() }))) },
  });

  // Public prosecutor
  registry.registerPath({
    method: 'get', path: '/api/cases/{id}/releases', request: { params: id },
    responses: { 200: answer('Packages released to prosecutors, and the prosecutors to choose from', caseReleases) },
  });
  registry.registerPath({
    method: 'post', path: '/api/cases/{id}/export/{exportId}/releases', request: { params: id.extend({ exportId: z.string() }), body: json(releaseBody) },
    responses: { 201: answer('Released', made), 409: { description: 'The package may not be handed out' } },
  });
  registry.registerPath({
    method: 'post', path: '/api/cases/{id}/releases/{releaseId}/withdraw', request: { params: id.extend({ releaseId: z.string() }), body: json(withdrawReleaseBody) },
    responses: { 200: answer('Withdrawn', made), 409: { description: 'Withdrawn already' } },
  });
  registry.registerPath({
    method: 'get', path: '/api/released-packages', responses: { 200: answer('What is released to you now', z.array(releasedPackage)) },
  });
  registry.registerPath({
    method: 'get', path: '/api/released-packages/{id}/download', request: { params: id },
    responses: {
      200: { description: 'The package', content: { 'application/zip': { schema: z.string().openapi({ format: 'binary' }) } } },
      404: { description: 'No such package was released to you' },
      409: { description: 'Withdrawn, expired, or changed since it was released' },
    },
  });

  // Station head and cyber security head
  registry.registerPath({
    method: 'get', path: '/api/station/sign-in', responses: { 200: answer('Accounts of your station', z.array(signInAccount)) },
  });
  registry.registerPath({
    method: 'get', path: '/api/station/log', description: 'Without cases, files, names and reasons.', request: { query: stationLogQuery },
    responses: { 200: answer('Newest first', z.array(stationLogEntry)) },
  });
  registry.registerPath({
    method: 'post', path: '/api/station/sign-in/{id}/demand-authenticator', request: { params: id, body: json(demandBody) }, responses: { 200: answer('Demanded', NOTHING) },
  });
  registry.registerPath({
    method: 'post', path: '/api/station/sign-in/{id}/end-sessions', request: { params: id }, responses: { 200: answer('Signed out', z.object({ ended: z.number() })) },
  });
  for (const action of ['block', 'lift-block'] as const) {
    registry.registerPath({
      method: 'post', path: `/api/station/sign-in/{id}/${action}`, request: { params: id, body: json(reasonBody) },
      responses: { 200: answer(action === 'block' ? 'Blocked and signed out' : 'Lifted', NOTHING), 409: { description: 'The account is not in that state' } },
    });
  }
  registry.registerPath({
    method: 'get', path: '/api/station/appointments', responses: { 200: answer('Posts of your station', appointments) },
  });
  registry.registerPath({
    method: 'post', path: '/api/station/appointments', request: { body: json(appointmentBody) },
    responses: { 201: answer('Invited', made), 403: { description: 'An administrator fills this post' } },
  });
  registry.registerPath({
    method: 'patch', path: '/api/station/appointments/{id}/role', request: { params: id, body: json(appointmentRoleBody) },
    responses: { 200: answer('Changed', NOTHING), 403: { description: 'An administrator fills this post' } },
  });
  registry.registerPath({
    method: 'post', path: '/api/station/appointments/{id}/revoke', request: { params: id }, responses: { 200: answer('Taken away', NOTHING) },
  });
}
