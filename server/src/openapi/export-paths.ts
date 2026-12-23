/** Typed OpenAPI paths for case packages, original files and authorised references. */
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import './setup.js';
import {
  exportBodySchema, exportCloseBodySchema, exportPreviewBodySchema, exportPreviewSchema, exportViewSchema, originalBodySchema,
} from '../case-export/export.schemas.js';
import { findingSchema } from '../provenance/provenance.schemas.js';
import { referenceBodySchema, referenceCheckBodySchema, referenceSchema } from '../references/reference.schemas.js';

function answer(description: string, data: z.ZodType) {
  const schema = z.object({ success: z.boolean(), message: z.string(), data });
  return { description, content: { 'application/json': { schema } } };
}
const body = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
const file = (description: string) => ({ description, content: { 'application/octet-stream': { schema: z.string().openapi({ format: 'binary' }) } } });

export function registerExportPaths(registry: OpenAPIRegistry): void {
  const params = z.object({ id: z.string() });
  const one = params.extend({ exportId: z.string() });
  const id = z.object({ id: z.string() });
  const made = id.extend({ status: z.string() });
  registry.registerPath({
    method: 'post', path: '/api/cases/{id}/export', request: { params, body: body(exportBodySchema) },
    responses: {
      201: answer('The package, or the request that now waits for a second officer', made),
      400: { description: 'A sensitive case needs a reason' },
      409: { description: 'A chosen file may not be opened' },
    },
  });
  registry.registerPath({
    method: 'get', path: '/api/cases/{id}/exports', request: { params },
    responses: { 200: answer('Packages and requests of this case, newest first', z.array(exportViewSchema)) },
  });
  registry.registerPath({
    method: 'post', path: '/api/cases/{id}/export/preview', request: { params, body: body(exportPreviewBodySchema) },
    responses: { 200: answer('What a package would hold, and what stays out and why', exportPreviewSchema) },
  });
  registry.registerPath({
    method: 'post', path: '/api/cases/{id}/export/{exportId}/approve', request: { params: one },
    responses: {
      200: answer('Approved and built', id),
      403: { description: 'The one who asked cannot approve, and rights may be missing' },
      409: { description: 'The request no longer waits for a decision' },
    },
  });
  for (const action of ['refuse', 'withdraw'] as const) {
    registry.registerPath({
      method: 'post', path: `/api/cases/{id}/export/{exportId}/${action}`, request: { params: one, body: body(exportCloseBodySchema) },
      responses: { 200: answer('Closed. A package that was made can no longer be downloaded', id), 403: { description: 'Not this officer\u2019s decision' }, 409: { description: 'Decided already' } },
    });
  }
  registry.registerPath({
    method: 'get', path: '/api/cases/{id}/export/{exportId}/download', request: { params: one },
    responses: {
      200: file('The package. Rights are checked again now'),
      403: { description: 'The right to export this case was withdrawn' },
      404: { description: 'There is no finished package' },
      409: { description: 'The package was approved for another officer, or something it rests on has changed since it was built' },
    },
  });
  registry.registerPath({
    method: 'post', path: '/api/evidence/{id}/original', request: { params, body: body(originalBodySchema) },
    responses: {
      200: file('The untouched file as it was received'),
      403: { description: 'No right to the original file, or the fresh code is missing' },
      409: { description: 'The file may not be opened' },
    },
  });
  const ofCase = z.object({ caseId: z.string() });
  registry.registerPath({
    method: 'get', path: '/api/cases/{caseId}/authorised-references', request: { params: ofCase },
    responses: { 200: answer('Answers of agencies that officers brought in. No agency is asked by this system', z.array(referenceSchema)) },
  });
  registry.registerPath({
    method: 'post', path: '/api/cases/{caseId}/authorised-references', request: { params: ofCase, body: body(referenceBodySchema) },
    responses: {
      201: answer('The reference as it is now on record', referenceSchema),
      404: { description: 'The file is not part of this case' },
      409: { description: 'The stored file is not the one the agency described' },
    },
  });
  registry.registerPath({
    method: 'post', path: '/api/cases/{caseId}/reference-checks', request: { params: ofCase, body: body(referenceCheckBodySchema) },
    responses: {
      200: answer('The results that are already there: nothing they rest on has changed', z.array(findingSchema)),
      201: answer('One result for each field, with its reasons', z.array(findingSchema)),
      404: { description: 'A file is not part of this case' },
      409: { description: 'The file is not recorded as an authorised reference' },
    },
  });
}
