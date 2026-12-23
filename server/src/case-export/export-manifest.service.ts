/**
 * The signed list of what is in a package, what was left out and why. Version 2 holds redacted copies.
 * Packages of version 1 held the original files; they can still be checked, but are not made or handed out any more.
 */
import type { AuditLog } from '../generated/prisma/client.js';
import { ledgerStateOf } from '../ledger/evidence-anchoring.service.js';
import { scanStateOf } from '../evidence/scan-state.js';
import type { WhatFile } from '../evidence/what-file-is.js';
import type { ExportedTimes } from '../evidence/times/times-for-export.js';
import { LEFT_OUT, PAGE_LEFT_OUT, REDACTION_VERSION } from './copy-words.js';
import type { PackagedFindings } from './export-findings.service.js';
import { sha256OfText } from './package-entries.js';
import type { PlannedFile } from './package-plan.js';
import type { SignatureFacts } from './signature-words.js';

export const COMPARISONS_ENTRY = 'comparisons.json';

export interface ManifestFileEntry {
  id: string;
  /** An FIR is the complaint and never evidence. Absent from packages made before this was noted. */
  what?: Pick<WhatFile, 'kind' | 'note'>;
  /** The name of the original, redacted. */
  originalFileName: string;
  /** Fingerprints of the original, which is not in the package. */
  sha256Hash: string;
  sha512Hash: string;
  mimeType: string | null;
  sizeBytes: number;
  uploadedAt: string | null;
  /** Null for a file from before versions were counted. */
  documentVersion: { documentId: string; version: number } | null;
  ledgerTxId: string | null;
  /** RECORDED means an entry was made. Whether it still agrees is not checked here. */
  ledgerState: string;
  /** CLEAN, or why not. */
  virusScan: string;
  /** What looked at the file, and whether that was only a stand-in. */
  virusScanner: string | null;
  /** The redacted copy in the package, or null when the file stays out. */
  copy: { path: string; sha256: string; kind: string; pages: number[]; notCarriedOver: readonly string[] } | null;
  leftOut: { code: string; reason: string } | null;
  pagesLeftOut: Array<{ page: number; code: string; reason: string }>;
  signatures: SignatureFacts | null;
  /** What is known about the time before upload, redacted. Absent from packages made before it was recorded. */
  times?: ExportedTimes;
}

export interface ManifestEvent {
  action: string;
  occurredAt: string;
  actor: string | null;
  details: string;
}

/** Who asked for the package, or approved it. */
export interface ExportOfficer {
  id: string;
  name: string;
  role: string | null;
  /** Their police station. */
  station: string | null;
}

export interface ExportFilters {
  /** The files that were picked, or null when every file of the case was asked for. */
  evidenceIds: string[] | null;
}

export interface ExportManifest {
  version: '2.0';
  generatedAt: string;
  caseId: string;
  exportId: string;
  exportedBy: string;
  requestedBy: ExportOfficer;
  /** Null: the case was ROUTINE, so no second officer was needed. */
  approval: { approvedBy: ExportOfficer; approvedAt: string; reason: string } | null;
  filters: ExportFilters;
  redaction: { version: string; what: string };
  files: ManifestFileEntry[];
  /** The results of the checks are a file of their own: it is the same for the same case, files and rules. */
  comparisons: { path: string; sha256: string; count: number; leftOut: number; failedChecks: number };
  chainOfCustody: ManifestEvent[];
}

const WHAT = 'The files in this package are redacted copies, written anew as plain text or tables. They are not the originals. '
  + 'Names and numbers that are on record for protected people are taken out, also in other spellings that sound the same. No rule finds every spelling. '
  + 'Anything that could not be redacted without doubt is left out and listed here.';

const day = (date: Date | null | undefined) => date?.toISOString() ?? null;

function entryOf({ file, what, name, path, result, signatures }: PlannedFile): ManifestFileEntry {
  const copy = 'copy' in result ? result.copy : null;
  return {
    id: file.id,
    what: { kind: what.kind, note: what.note },
    originalFileName: name,
    sha256Hash: file.sha256Hash,
    sha512Hash: file.sha512Hash,
    mimeType: file.detectedMimeType,
    sizeBytes: Number(file.sizeBytes),
    uploadedAt: day(file.uploadedAt),
    documentVersion: file.version && { documentId: file.version.documentId, version: file.version.version },
    ledgerTxId: file.ledgerTxId,
    ledgerState: ledgerStateOf(file),
    virusScan: scanStateOf(file),
    virusScanner: file.scanEngine,
    copy: copy && { path: path!, sha256: sha256OfText(copy.text), kind: copy.mimeType, pages: copy.pages, notCarriedOver: copy.notCarriedOver },
    leftOut: 'leftOut' in result ? { code: result.leftOut, reason: LEFT_OUT[result.leftOut] } : null,
    pagesLeftOut: (copy?.pagesLeftOut ?? []).map(({ page, code }) => ({ page, code, reason: PAGE_LEFT_OUT[code] })),
    signatures,
  };
}

export function buildExportManifest(
  caseId: string,
  request: Pick<ExportManifest, 'exportId' | 'requestedBy' | 'approval' | 'filters'>,
  planned: PlannedFile[],
  comparisons: { json: string; content: PackagedFindings },
  auditLogs: AuditLog[],
  times: Map<string, ExportedTimes> = new Map(),
): ExportManifest {
  const { content, json } = comparisons;
  return {
    version: '2.0',
    generatedAt: new Date().toISOString(),
    caseId,
    exportedBy: request.requestedBy.id,
    ...request,
    redaction: { version: REDACTION_VERSION, what: WHAT },
    files: planned.map((one) => ({ ...entryOf(one), times: times.get(one.file.id) })),
    comparisons: {
      path: COMPARISONS_ENTRY, sha256: sha256OfText(json), count: content.findings.length, leftOut: content.leftOut.length, failedChecks: content.failedChecks.length,
    },
    chainOfCustody: auditLogs.map((log) => ({
      action: log.action,
      occurredAt: log.createdAt.toISOString(),
      actor: log.userId || log.actorType,
      details: log.purpose || `Resource: ${log.resourceType} - ${log.resourceId}`,
    })),
  };
}
