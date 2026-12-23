/**
 * Route registration barrel.
 *
 * This is the single place where every feature router is:
 *   1. Imported.
 *   2. Mounted at its base path.
 *
 * To add a new feature:
 *   1. Create `routes/<feature>.routes.ts` and define its Router there.
 *   2. Import the router below and add `app.use(basePath, router)` inside
 *      `registerRoutes`.
 *
 * Usage in `app.ts`:
 *   ```ts
 *   import { registerRoutes } from './routes/index.js';
 *   registerRoutes(app);
 *   ```
 */

import type { Express } from 'express';
import { evidenceRouter } from './evidence.routes.js';
import { mediaRouter } from './media.routes.js';
import { evidenceChecksRouter } from './evidence-checks.routes.js';
import { fileTimesRouter } from './file-times.routes.js';
import { fileChecksRouter } from './file-checks.routes.js';
import { caseFirRouter, firIntakeRouter } from './fir.routes.js';
import { recordingUploadRouter } from './recording-upload.routes.js';
import { invitedUserRouter } from './invited-user.routes.js';
import { healthRouter, readyRouter } from './health.routes.js';
import { caseRouter } from './case.routes.js';
import { cdrRouter } from './cdr.routes.js';
import { moneyRouter } from './money.routes.js';
import { policeStationRouter } from './police-station.routes.js';
import { entityResolutionRouter } from './entity-resolution.routes.js';
import { peopleRouter } from './people.routes.js';
import { faceRecognitionRouter } from './face-recognition.routes.js';
import { graphRouter } from './graph.routes.js';
import { mapRouter } from './map.routes.js';
import { nlQueryRouter } from './nl-query.routes.js';
import { semanticSearchRouter } from './semantic-search.routes.js';
import { caseExportRouter } from './case-export.routes.js';
import { auditRouter } from './audit.routes.js';
import { ledgerRouter } from './ledger.routes.js';
import { exportVerifyRouter } from './export-verify.routes.js';
import { caseTimelineRouter } from './case-timeline.routes.js';
import { caseExportDownloadRouter } from './case-export-download.routes.js';
import { telemetryRouter } from './telemetry.routes.js';
import { warrantRouter } from './warrant.routes.js';
import { memoryRouter } from './memory.routes.js';
import { preferencesRouter } from './preferences.routes.js';
import { unmaskRouter } from './unmask.routes.js';
import { offenceRouter } from './offence.routes.js';
import { meRouter } from './me.routes.js';

import { erasureRouter } from './erasure.routes.js';
import { directAccessRouter } from './direct-access.routes.js';
import { accessRouter, inquiryRouter, crossScopeSearchRouter2 } from './access.routes.js';
import { dlpRouter, watermarkRouter } from './dlp.routes.js';
import { breakGlassRouter } from './break-glass.routes.js';
import { insiderRouter } from './insider.routes.js';
import dashboardRouter from './dashboard.routes.js';
import { userRouter } from './user.routes.js';
import { provenanceRouter } from './provenance.routes.js';
import { financeRouter } from './finance.routes.js';
import { correctionsRouter } from './corrections.routes.js';
import { referencesRouter } from './references.routes.js';
import { sourceLinkRouter } from './source-link.routes.js';
import { secondReaderFileRouter, secondReaderRouter } from './second-reader.routes.js';
import { caseReleaseRouter, releasedPackageRouter } from './release.routes.js';
import { stationRouter } from './station.routes.js';
import { uploadsRouter } from './uploads.routes.js';

/**
 * Mount all application routers onto the Express app.
 * Call this once, after body-parsing middleware but before the error handler.
 */
export function registerRoutes(app: Express): void {
  app.use('/healthz', healthRouter);
  app.use('/readyz', readyRouter);
  app.use('/api/health/ready', readyRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/evidence', evidenceRouter);
  app.use('/api/evidence', mediaRouter);
  app.use('/api/evidence', fileTimesRouter);
  app.use('/api/evidence', secondReaderFileRouter);
  app.use('/api/second-reader', secondReaderRouter);
  app.use('/api/evidence', evidenceChecksRouter);
  app.use('/api/fir-intakes', firIntakeRouter);
  app.use('/api/evidence', recordingUploadRouter);
  app.use('/api/invited-users', invitedUserRouter);
  app.use('/api/users', userRouter);
  app.use('/api/cases', caseRouter);
  app.use('/api/cases', caseFirRouter);
  app.use('/api/cases/:caseId/cdr', cdrRouter);
  app.use('/api/cases/:id/money', moneyRouter);
  app.use('/api/cases', caseExportRouter);
  app.use('/api/police-stations', policeStationRouter);
  app.use('/api/entity-resolution', entityResolutionRouter);
  app.use('/api/people', peopleRouter);
  app.use('/api/faces', faceRecognitionRouter);
  app.use('/api/graph', graphRouter);
  app.use('/api/map', mapRouter);
  app.use('/api/nl-query', nlQueryRouter);
  app.use('/api/semantic-search', semanticSearchRouter);
  app.use('/api/audit', auditRouter);
  app.use('/api/ledger', ledgerRouter);
  app.use('/api/exports', exportVerifyRouter);
  app.use('/api/cases/:id/timeline', caseTimelineRouter);
  app.use('/api/cases', caseExportDownloadRouter);
  app.use('/api/cases', caseReleaseRouter);
  app.use('/api/released-packages', releasedPackageRouter);
  app.use('/api/uploads', uploadsRouter);
  app.use('/api/station', stationRouter);
  app.use('/api/telemetry', telemetryRouter);
  app.use('/api/warrants', warrantRouter);
  app.use('/api/unmask', unmaskRouter);
  app.use('/api/offences', offenceRouter);
  app.use('/api/erasure', erasureRouter);
  app.use('/api/direct-access', directAccessRouter);
  app.use('/api', memoryRouter);
  app.use('/api', preferencesRouter);
  app.use('/api', provenanceRouter);
  app.use('/api', sourceLinkRouter);
  app.use('/api', financeRouter);
  app.use('/api', correctionsRouter);
  app.use('/api', referencesRouter);
  app.use('/api', fileChecksRouter);
  app.use('/api/me', meRouter);
  // X1 Need-to-Know routes
  app.use('/api/inquiries', inquiryRouter);
  app.use('/api/search', crossScopeSearchRouter2);
  app.use('/api/access-requests', accessRouter);
  app.use('/api/access/break-glass', breakGlassRouter);
  // X2 DLP routes
  app.use('/api/dlp', dlpRouter);
  app.use('/api/watermark', watermarkRouter);
  // X3 Insider routes
  app.use('/api/insider', insiderRouter);
}

