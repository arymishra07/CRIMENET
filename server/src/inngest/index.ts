import { vectorReconciler } from './vector-reconciler.js';
import { zoneRiskRecompute, zoneRiskRefresh } from './zone-risk-recompute.js';
import { auditThreatMonitor } from './audit-threat-monitor.js';
import { verifyAuditChain } from './audit-verify.js';
import { anchorAuditLog } from './audit-anchor.js';
import { anchorDirectRecords, checkStoredOriginals, verifyDirectRecords, watchDirectAccess } from './direct-access.js';
import { flagBreakGlassReviews } from './break-glass-review.js';
import { rescanEvidence } from './rescan-evidence.js';
import { tidyStoredCopies } from './tidy-copies.js';
import { endUnusedFirIntakes, firIntakeReceived } from './fir-intake.js';
import { checkSentRecording, endOldRecordingUploads } from './recording-upload.js';
import { anchorWaitingFiles, retryLedgerAnchor } from './ledger-anchor-retry.js';
import { processEvidence } from './functions/process-evidence.js';
import { checkEvidence } from './functions/check-evidence.js';
import { graphProjector } from './functions/graph-projector.js';
import { graphDriftMonitor } from './functions/graph-drift.js';
import { computeAnalytics } from './functions/compute-analytics.js';
import { cleanupExpiredThreads } from './functions/cleanup-expired-threads.js';
import { resolveCdrCellTowers } from './functions/cdr-tower-resolve.function.js';
import { readEvidencePages } from './steps/read-pages.step.js';
import { runRetentionJob } from '../ops/retention.job.js';
import { insiderRiskCron, jmlCron } from '../jobs/insider.jobs.js';

// All functions exported as an array for the Inngest serve handler.
export const functions = [
  processEvidence,
  readEvidencePages,
  checkEvidence,
  vectorReconciler,
  zoneRiskRecompute,
  zoneRiskRefresh,
  auditThreatMonitor,
  verifyAuditChain,
  anchorAuditLog,
  watchDirectAccess,
  checkStoredOriginals,
  anchorDirectRecords,
  verifyDirectRecords,
  flagBreakGlassReviews,
  rescanEvidence,
  tidyStoredCopies,
  firIntakeReceived,
  endUnusedFirIntakes,
  checkSentRecording,
  endOldRecordingUploads,
  anchorWaitingFiles,
  retryLedgerAnchor,
  graphProjector,
  graphDriftMonitor,
  computeAnalytics,
  cleanupExpiredThreads,
  resolveCdrCellTowers,
  runRetentionJob,
  insiderRiskCron,
  jmlCron,
];
