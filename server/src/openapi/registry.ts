import { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { FirAnswerKind } from '../generated/prisma/enums.js';
import { createPoliceStationBodySchema, updatePoliceStationBodySchema } from '../validations/police-station.validation.js';
import './setup.js';
import { registerComponents } from './components.js';
import { registerAccessPaths } from './access-paths.js';
import { registerProvenancePaths } from './provenance-paths.js';
import { registerExportPaths } from './export-paths.js';
import { registerFinancePaths } from './finance-paths.js';
import { registerFileChecksPaths } from './file-checks-paths.js';
import { registerFirAndTimesPaths } from './fir-and-times-paths.js';
import { registerImportPaths } from './import-paths.js';
import { registerCorrectionPaths } from './correction-paths.js';
import { registerMediaPaths } from './media-paths.js';
import { registerSourceLinkPaths } from './source-link-paths.js';
import { registerErasurePaths } from './erasure-paths.js';
import { registerSecondReaderPaths } from './second-reader-paths.js';
import { registerDirectAccessPaths } from './direct-access-paths.js';
import { registerRecordingUploadPaths } from './recording-upload-paths.js';
import { WORKING_CHECKS } from '../evidence/copies/how-kept.schemas.js';
import { SCAN_STATES } from '../evidence/scan-state.js';
import { registerDesignationPaths } from './designation-paths.js';
import { registerPersonProtectionPaths } from './person-protection-paths.js';
import { caseFilesQuery } from '../evidence/case-files.js';
import { caseOverviewAnswer, evidenceDetailAnswer, evidenceListAnswer, evidenceUploadAnswer, linkChartAnswer, peopleListAnswer, personProfileAnswer } from './response-fields.js';
import { FollowUpCallsRequestSchema, TowerDumpRequestSchema, FirstLastContactRequestSchema, ConferenceCallsRequestSchema, TopContactsRequestSchema, ImeiImsiMapRequestSchema, BurstDetectionRequestSchema, RoamingPeriodsRequestSchema, CommonNumbersRequestSchema, LocationTrailRequestSchema, ActivityHeatmapRequestSchema } from '../cdr/cdr.schemas.js';
import { CallFilterSchema, CallListQuerySchema, DailyCallsRequestSchema } from '../cdr/call-list.schemas.js';
import { TransferFilterSchema, TransferListQuerySchema } from '../money/transfer-list.schemas.js';
import { demandAuthenticatorSchema, resetSecondFactorSchema } from '../validations/invited-user.validation.js';
import { createCaseBodySchema, updateCaseBodySchema } from '../validations/case.validation.js';
import { journalEntryBodySchema } from '../cases/case-overview.schemas.js';
import { SearchOffenceQuerySchema } from '../offence/offence.schemas.js';
import { listPeopleQuerySchema } from '../people/people.schemas.js';
import { addTeamMemberSchema } from '../cases/case-team.controller.js';

export const registry = new OpenAPIRegistry();



registry.registerPath({
  method: 'post',
  path: '/api/access-requests',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/access-requests/{id}/withdraw',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

// /api/audit/stats and /api/dashboard/summary are registered with named schemas in components.ts
registerComponents(registry);
registerAccessPaths(registry);
registerProvenancePaths(registry);
registerExportPaths(registry);
registerFinancePaths(registry);
registerCorrectionPaths(registry);
registerMediaPaths(registry);
registerFirAndTimesPaths(registry);
registerRecordingUploadPaths(registry);
registerFileChecksPaths(registry);
registerSourceLinkPaths(registry);
registerErasurePaths(registry);
registerDirectAccessPaths(registry);
registerSecondReaderPaths(registry);
registerDesignationPaths(registry);
registerPersonProtectionPaths(registry);

registry.registerPath({
  method: 'get',
  path: '/api/audit/tail',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/audit',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/audit/verify',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases',
  request: { body: { content: { 'application/json': { schema: createCaseBodySchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases',
  request: { query: updateCaseBodySchema },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{id}',
  request: { params: z.object({ id: z.string() }), query: updateCaseBodySchema },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'patch',
  path: '/api/cases/{id}',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: updateCaseBodySchema } } } },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{id}/archive',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{caseId}/cdr/numbers',
  request: { params: z.object({ caseId: z.string() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{caseId}/cdr/calls',
  request: { params: z.object({ caseId: z.string() }), query: CallListQuerySchema },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{caseId}/cdr/calls/download',
  request: { params: z.object({ caseId: z.string() }), query: CallFilterSchema },
  responses: {
    200: { description: 'Success', content: { 'text/csv': { schema: z.string() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{caseId}/cdr/cells',
  request: { params: z.object({ caseId: z.string() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/daily-calls',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: DailyCallsRequestSchema } } } },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/common-numbers',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: CommonNumbersRequestSchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/top-contacts',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: TopContactsRequestSchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/first-last',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: FirstLastContactRequestSchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/imei-imsi',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: ImeiImsiMapRequestSchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/tower-dump',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: TowerDumpRequestSchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/location-trail',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: LocationTrailRequestSchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/conference-calls',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: ConferenceCallsRequestSchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/follow-up-calls',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: FollowUpCallsRequestSchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/activity-heatmap',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: ActivityHeatmapRequestSchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/burst-detection',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: BurstDetectionRequestSchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/roaming-periods',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: RoamingPeriodsRequestSchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/cdr/towers/import',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/dlp/tripwires',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/dlp/tripwires',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'delete',
  path: '/api/dlp/tripwires/{id}',
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/dlp/budget',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/dlp/devices',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/dlp/devices',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'delete',
  path: '/api/dlp/devices/{id}',
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/entity-resolution/cases/{caseId}/name-links',
  request: { params: z.object({ caseId: z.string() }) },
  responses: {
    200: { description: 'Records of the case joined on a name alone', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/entity-resolution/candidates',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/entity-resolution/candidates/{id}',
  request: { params: z.object({ id: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/entity-resolution/candidates/{id}/confirm',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/entity-resolution/candidates/{id}/reject',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/entity-resolution/candidates/bulk-reject',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/entity-resolution/merges/{id}/undo',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/erasure/request',
  request: { body: { content: { 'application/json': { schema: z.object({ caseId: z.string(), reason: z.string() }) } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/erasure/{id}/approve',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/erasure/{id}/execute',
  request: { params: z.object({ id: z.string() }) },
  responses: {
    409: { description: 'Erasure is switched off. Nothing is deleted.' }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/evidence/cases/{caseId}',
  request: {
    params: z.object({ caseId: z.string() }),
    query: z.object({ sourceType: z.string().optional() }),
    body: {
      content: {
        'multipart/form-data': {
          schema: z.object({
            /** The file of this case that the upload is a corrected or newer copy of. Sent ahead of the file. */
            newVersionOf: z.string().optional(),
            /** JSON, sent ahead of the file: when (collectedAt, with its offset), by whom (collectedBy) and from what (source) it was collected. */
            collection: z.string().optional(),
            /**
             * "Is this an FIR?", sent ahead of the file: THIS_CASE, OTHER_MATTER or NOT_FIR. A PDF, a Word file or a picture given as a
             * paper that comes without it is taken, but it is no proof until an officer has answered.
             */
            firAnswer: z.enum(FirAnswerKind).optional(),
            file: z.string().openapi({ format: 'binary' }),
          }),
        },
      },
    },
  },
  responses: {
    202: evidenceUploadAnswer
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/evidence/cases/{caseId}',
  request: { params: z.object({ caseId: z.string() }), query: caseFilesQuery },
  responses: {
    200: evidenceListAnswer
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/evidence/{id}',
  request: { params: z.object({ id: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: evidenceDetailAnswer
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/evidence/{id}/viewer-session',
  request: { params: z.object({ id: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/evidence/{id}/tile/{page}',
  request: { params: z.object({ id: z.string(), page: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/evidence/{id}/download-working-copy',
  request: { params: z.object({ id: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/evidence/{id}/verify',
  description:
    'Compares the stored file with the fingerprint taken at receipt, and asks the ledger, as two separate answers. `verified` is kept for older programs: it is also true when the ledger never held the file. Use `storedIntact` and `ledgerVerified`. None of these says who made the file or whether it is true.',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.object({
      verified: z.boolean(),
      storedIntact: z.boolean(),
      ledgerVerified: z.boolean(),
      stored: z.enum(['MATCH', 'MISMATCH', 'MISSING', 'NOT_CHECKED']),
      ledger: z.enum(['MATCH', 'MISMATCH', 'NOT_ANCHORED', 'MISSING', 'NOT_CHECKED']),
      copies: z.array(z.object({ id: z.string(), kind: z.string(), stored: z.enum(['MATCH', 'MISMATCH', 'MISSING', 'NOT_CHECKED']) })),
      working: z.enum(WORKING_CHECKS).describe('The copy that is used for reading. REPLACED: it had been changed, and was made again from the original. NOT_CHECKED also when the original did not match or the file is locked'),
    }) } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/evidence/{id}/scan',
  description: 'Scans a stored file that no virus scanner has cleared yet. It stays locked unless the scan finds nothing.',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.object({}) } } } },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.object({ scanState: z.enum(SCAN_STATES) }) } } },
    503: { description: 'No virus scanner is set up' }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/evidence/{id}/reprocess',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/evidence/{id}/timeline',
  request: { params: z.object({ id: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registerImportPaths(registry);

const caseFaceSchema = z.object({
  id: z.string(),
  status: z.enum(['PENDING', 'CONFIRMED', 'REJECTED']),
  qualityScore: z.number().nullable(),
  foundAt: z.string(),
  decidedAt: z.string().nullable(),
  evidence: z.object({ id: z.string(), originalFileName: z.string() }),
  person: z.object({ id: z.string(), fullName: z.string().nullable() }).nullable(),
  comparable: z.boolean(),
  suggestions: z.array(
    z.object({ personId: z.string(), fullName: z.string(), similarity: z.number(), inThisCase: z.boolean() }),
  ),
});

registry.registerPath({
  method: 'get',
  path: '/api/faces/case/{caseId}',
  request: { params: z.object({ caseId: z.string() }) },
  responses: {
    200: {
      description: 'Faces found in the photographs of a case',
      content: { 'application/json': { schema: z.object({ data: z.array(caseFaceSchema) }) } },
    },
  },
});

registry.registerPath({
  method: 'get',
  path: '/api/faces/{id}/image',
  request: { params: z.object({ id: z.string() }) },
  responses: { 200: { description: 'The face, watermarked', content: { 'image/png': { schema: z.any() } } } },
});

registry.registerPath({
  method: 'post',
  path: '/api/faces/{id}/confirm',
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { 'application/json': { schema: z.object({ personId: z.string() }) } } },
  },
  responses: { 200: { description: 'Confirmed', content: { 'application/json': { schema: z.any() } } } },
});

registry.registerPath({
  method: 'post',
  path: '/api/faces/{id}/reject',
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { 'application/json': { schema: z.object({ personId: z.string().optional() }) } } },
  },
  responses: { 200: { description: 'Saved', content: { 'application/json': { schema: z.any() } } } },
});

registry.registerPath({
  method: 'post',
  path: '/api/faces/search',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/graph/{caseId}/centrality',
  request: { params: z.object({ caseId: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/graph/{caseId}/communities',
  request: { params: z.object({ caseId: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/graph/{caseId}/link-predictions',
  request: { params: z.object({ caseId: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/graph/{caseId}/anomalies',
  request: { params: z.object({ caseId: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/graph/{caseId}/chart',
  request: { params: z.object({ caseId: z.string() }) },
  responses: {
    200: linkChartAnswer
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/graph/{caseId}/edges',
  request: { params: z.object({ caseId: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/insider/admin/personnel-events',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/insider/acknowledge-notice',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/insider/heatmap',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/insider/alerts',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/ledger/tx-history',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/ledger/proof/{id}',
  request: { params: z.object({ id: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/exports/verify',
  request: {
    body: { content: { 'multipart/form-data': { schema: z.object({ package: z.string().openapi({ format: 'binary' }) }) } } },
  },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{id}/timeline',
  request: { params: z.object({ id: z.string() }), query: z.object({ from: z.string().optional(), to: z.string().optional() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

const securityAlertSchema = z.object({
  id: z.string(),
  kind: z.string(),
  severity: z.string(),
  status: z.enum(['OPEN', 'ACK', 'CLOSED']),
  createdAt: z.string(),
  /** null: the system raised it about itself. */
  user: z.object({ id: z.string(), name: z.string(), role: z.string().nullable() }).nullable(),
  handledBy: z.string().nullable(),
  facts: z.array(z.object({ name: z.string(), value: z.string() })),
});

registry.registerPath({
  method: 'get',
  path: '/api/insider/security-alerts',
  request: { query: z.object({ show: z.enum(['unresolved', 'closed']).optional() }) },
  responses: {
    200: {
      description: 'Security alerts, newest first',
      content: { 'application/json': { schema: z.object({ data: z.array(securityAlertSchema) }) } },
    },
  },
});

registry.registerPath({
  method: 'patch',
  path: '/api/insider/security-alerts/{id}',
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { 'application/json': { schema: z.object({ status: z.enum(['ACK', 'CLOSED']) }) } } },
  },
  responses: { 200: { description: 'Updated', content: { 'application/json': { schema: z.any() } } } },
});

registry.registerPath({
  method: 'get',
  path: '/api/audit/entries/{seq}/verify',
  request: { params: z.object({ seq: z.string() }) },
  responses: {
    200: {
      description: 'One audit entry recomputed from the database',
      content: {
        'application/json': {
          schema: z.object({
            data: z.object({ seq: z.number(), contentMatches: z.boolean(), linkMatches: z.boolean(), checkedAt: z.string() }),
          }),
        },
      },
    },
  },
});

registry.registerPath({
  method: 'post',
  path: '/api/audit/snapshot',
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/ledger/verify-entry/{id}',
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/ledger/verify-chain',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/ledger/verify-hash',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/map/incidents',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/map/zones',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/me/activity',
  responses: {
    204: { description: 'The session stays open for another idle period' }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/me/last-sign-in',
  responses: {
    200: {
      description: 'The sign-in before the present one, or null when there is none',
      content: { 'application/json': { schema: z.object({
        success: z.literal(true), message: z.string(),
        data: z.object({ id: z.string(), at: z.string(), address: z.string().nullable() }).nullable(),
      }) } },
    },
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/me/not-me',
  responses: {
    200: {
      description: 'Every other session of the account has been ended and an alert raised',
      content: { 'application/json': { schema: z.object({
        success: z.literal(true), message: z.string(), data: z.object({ sessionsEnded: z.number() }),
      }) } },
    },
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/me/permissions',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{caseId}/threads',
  request: { params: z.object({ caseId: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{caseId}/journal',
  request: { params: z.object({ caseId: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/facts',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/threads/{id}/messages',
  request: { params: z.object({ id: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'delete',
  path: '/api/threads/{id}',
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/facts/{id}/{action}',
  request: { params: z.object({ id: z.string(), action: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{id}/money/accounts',
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{id}/money/transfers',
  request: { params: z.object({ id: z.string() }), query: TransferListQuerySchema },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{id}/money/transfers/download',
  request: { params: z.object({ id: z.string() }), query: TransferFilterSchema },
  responses: {
    200: { description: 'Success', content: { 'text/csv': { schema: z.string() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{id}/money/trail',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{id}/money/mule-score',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{id}/money/upi-graph',
  request: { params: z.object({ id: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{id}/money/watch-list',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/nl-query',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/nl-query/changes',
  responses: {
    200: { description: 'Proposed graph changes waiting for a decision', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/nl-query/chat',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/nl-query/chat/{threadId}/resume',
  request: { params: z.object({ threadId: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/offences',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/people/{id}',
  request: { params: z.object({ id: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: personProfileAnswer
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/users',
  request: { query: z.object({ page: z.string().optional(), pageSize: z.string().optional() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/users/{id}/suspend',
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/users/{id}/restore',
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/users/{id}/reset-second-factor',
  request: {
    params: z.object({ id: z.string() }),
    body: { content: { 'application/json': { schema: resetSecondFactorSchema } } }
  },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/users/demand-new-authenticator',
  request: { body: { content: { 'application/json': { schema: demandAuthenticatorSchema } } } },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/users/{id}/end-sessions',
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/police-stations',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/police-stations',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/police-stations/{id}',
  request: { params: z.object({ id: z.string() }), query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'patch',
  path: '/api/police-stations/{id}',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'delete',
  path: '/api/police-stations/{id}',
  request: { params: z.object({ id: z.string() }) },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/me/preferences',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'put',
  path: '/api/me/preferences',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/playbooks',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/playbooks',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/semantic-search',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});


registry.registerPath({
  method: 'get',
  path: '/api/warrants',
  request: { query: z.object({}).passthrough() },
  responses: {
    200: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/warrants',
  request: { body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/warrants/{id}/approve',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/warrants/{id}/reject',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/warrants/{id}/revoke',
  request: { params: z.object({ id: z.string() }), body: { content: { 'application/json': { schema: z.any() } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/people',
  request: { query: listPeopleQuerySchema },
  responses: {
    200: peopleListAnswer
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{caseId}/overview',
  request: { params: z.object({ caseId: z.string() }) },
  responses: {
    200: caseOverviewAnswer
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/journal',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: journalEntryBodySchema } } } },
  responses: {
    201: { description: 'Success', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'get',
  path: '/api/cases/{caseId}/team/candidates',
  request: { params: z.object({ caseId: z.string() }) },
  responses: {
    200: { description: 'Officers who can be added to the case', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'post',
  path: '/api/cases/{caseId}/team',
  request: { params: z.object({ caseId: z.string() }), body: { content: { 'application/json': { schema: addTeamMemberSchema } } } },
  responses: {
    201: { description: 'Officer added', content: { 'application/json': { schema: z.any() } } }
  }
});

registry.registerPath({
  method: 'delete',
  path: '/api/cases/{caseId}/team/{userId}',
  request: { params: z.object({ caseId: z.string(), userId: z.string() }) },
  responses: {
    200: { description: 'Officer removed', content: { 'application/json': { schema: z.any() } } }
  }
});
