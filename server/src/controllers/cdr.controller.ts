/**
 * CDR Controller — one handler per analysis.
 *
 * Security invariants:
 * - caseId always comes from req.params (never req.body)
 * - Every run is audited with CDR_QUERY or TOWER_DUMP action
 * - towerDump additionally requires an active TOWER_DUMP warrant (enforced in route)
 * - Results are paginated and hard-capped (cdrQuery limit)
 */
import type { Request, Response } from 'express';
import { leadsStation } from '../auth/policy/index.js';
import { sessionUser } from '../auth/session-user.js';
import { AppError } from '../types/app-error.js';
import { AppResponse } from '../types/app-response.js';
import { audit } from '../audit/audit.service.js';
import {
  CommonNumbersRequestSchema,
  TopContactsRequestSchema,
  FirstLastContactRequestSchema,
  ImeiImsiMapRequestSchema,
  TowerDumpRequestSchema,
  LocationTrailRequestSchema,
  ConferenceCallsRequestSchema,
  FollowUpCallsRequestSchema,
  ActivityHeatmapRequestSchema,
  BurstDetectionRequestSchema,
  RoamingPeriodsRequestSchema,
} from '../cdr/cdr.schemas.js';
import { commonNumbers }      from '../cdr/common-numbers.service.js';
import { caseNumbers }        from '../cdr/numbers.service.js';
import { topContacts, firstLastContact } from '../cdr/top-contacts.service.js';
import { imeiImsiMap, locationContinuityScore } from '../cdr/imei-imsi.service.js';
import { towerDump }          from '../cdr/tower-dump.service.js';
import { locationTrail }      from '../cdr/location-trail.service.js';
import { conferenceCalls }    from '../cdr/conference-calls.service.js';
import { followUpCalls }      from '../cdr/follow-up-calls.service.js';
import { activityHeatmap }    from '../cdr/activity-heatmap.service.js';
import { burstDetection }     from '../cdr/burst-sql.service.js';
import { roamingPeriods, smsAnalysis } from '../cdr/roaming.service.js';
import { importCellTowersFromCsv } from '../cdr/cell-tower.service.js';
import { loadProtection } from '../sensitive/protected-text.js';
import { shownNames } from '../sensitive/shown-names.js';

function userId(req: Request): string {
  return ((req.session?.user as Record<string, unknown>)?.id as string) ?? 'unknown';
}

function caseId(req: Request): string {
  return req.params.caseId as string;
}

// ── Helpers ──────────────────────────────────────────────────────────────────

async function auditCdr(req: Request, params: unknown) {
  await audit.recordRead({
    action: 'CDR_QUERY',
    actorType: 'USER',
    outcome: 'SUCCESS',
    userId: userId(req),
    caseId: caseId(req),
    resourceType: 'call_record',
    metadata: params as Record<string, unknown>,
  });
}

async function auditTowerDump(req: Request, params: unknown) {
  await audit.record({
    action: 'TOWER_DUMP',
    actorType: 'USER',
    outcome: 'SUCCESS',
    userId: userId(req),
    caseId: caseId(req),
    resourceType: 'call_record',
    metadata: params as Record<string, unknown>,
  });
}

// ── Handlers ─────────────────────────────────────────────────────────────────

export async function getNumbers(req: Request, res: Response) {
  await auditCdr(req, { analysis: 'numbers' });
  const [page, { maskNumbers }] = await Promise.all([caseNumbers(caseId(req)), shownNames(req, caseId(req)).then((shown) => loadProtection(caseId(req), shown))]);
  // A list to choose from: a number that is not shown cannot be chosen, so it is counted instead.
  const rows = page.rows.filter((row) => maskNumbers(row.number) === row.number);
  AppResponse.ok(res, 'Numbers in this case', { ...page, rows, hidden: page.rows.length - rows.length });
}

export async function getCommonNumbers(req: Request, res: Response) {
  const body = CommonNumbersRequestSchema.safeParse(req.body);
  if (!body.success) throw AppError.badRequest(400, body.error.message);
  await auditCdr(req, body.data);
  const result = await commonNumbers(caseId(req), body.data.targets, body.data.range);
  AppResponse.ok(res, 'Common numbers', result);
}

export async function getTopContacts(req: Request, res: Response) {
  const body = TopContactsRequestSchema.safeParse(req.body);
  if (!body.success) throw AppError.badRequest(400, body.error.message);
  await auditCdr(req, body.data);
  const result = await topContacts(caseId(req), body.data.target, body.data.range);
  AppResponse.ok(res, 'Top contacts', result);
}

export async function getFirstLast(req: Request, res: Response) {
  const body = FirstLastContactRequestSchema.safeParse(req.body);
  if (!body.success) throw AppError.badRequest(400, body.error.message);
  await auditCdr(req, body.data);
  const result = await firstLastContact(caseId(req), body.data.target, body.data.counterparty);
  AppResponse.ok(res, 'First/last contact', result);
}

export async function getImeiImsiMap(req: Request, res: Response) {
  const body = ImeiImsiMapRequestSchema.safeParse(req.body);
  if (!body.success) throw AppError.badRequest(400, body.error.message);
  await auditCdr(req, body.data);
  const [swaps, score] = await Promise.all([
    imeiImsiMap(caseId(req), body.data.target),
    locationContinuityScore(caseId(req), body.data.target),
  ]);
  AppResponse.ok(res, 'IMEI/IMSI map', { ...swaps, locationContinuityScore: score });
}

export async function getTowerDump(req: Request, res: Response) {
  const body = TowerDumpRequestSchema.safeParse(req.body);
  if (!body.success) throw AppError.badRequest(400, body.error.message);
  await auditTowerDump(req, body.data);
  const result = await towerDump(caseId(req), body.data.towers, body.data.window);
  AppResponse.ok(res, 'Tower dump', result);
}

export async function getLocationTrail(req: Request, res: Response) {
  const body = LocationTrailRequestSchema.safeParse(req.body);
  if (!body.success) throw AppError.badRequest(400, body.error.message);
  await auditCdr(req, body.data);
  const result = await locationTrail(caseId(req), body.data.target, body.data.range);
  AppResponse.ok(res, 'Location trail', result);
}

export async function getConferenceCalls(req: Request, res: Response) {
  const body = ConferenceCallsRequestSchema.safeParse(req.body);
  if (!body.success) throw AppError.badRequest(400, body.error.message);
  await auditCdr(req, body.data);
  const result = await conferenceCalls(caseId(req), body.data.overlapSeconds, body.data.range, body.data.target);
  AppResponse.ok(res, 'Conference calls', result);
}

export async function getFollowUpCalls(req: Request, res: Response) {
  const body = FollowUpCallsRequestSchema.safeParse(req.body);
  if (!body.success) throw AppError.badRequest(400, body.error.message);
  await auditCdr(req, body.data);
  const result = await followUpCalls(caseId(req), body.data.a, body.data.b, body.data.windowMinutes);
  AppResponse.ok(res, 'Follow-up calls', result);
}

export async function getActivityHeatmap(req: Request, res: Response) {
  const body = ActivityHeatmapRequestSchema.safeParse(req.body);
  if (!body.success) throw AppError.badRequest(400, body.error.message);
  await auditCdr(req, body.data);
  const result = await activityHeatmap(caseId(req), body.data.target, body.data.range);
  AppResponse.ok(res, 'Activity heatmap', result);
}

export async function getBurstDetection(req: Request, res: Response) {
  const body = BurstDetectionRequestSchema.safeParse(req.body);
  if (!body.success) throw AppError.badRequest(400, body.error.message);
  await auditCdr(req, body.data);
  const result = await burstDetection(
    caseId(req), body.data.target, body.data.windowMinutes,
    body.data.threshold, body.data.range,
  );
  AppResponse.ok(res, 'Burst detection', result);
}

export async function getRoamingPeriods(req: Request, res: Response) {
  const body = RoamingPeriodsRequestSchema.safeParse(req.body);
  if (!body.success) throw AppError.badRequest(400, body.error.message);
  await auditCdr(req, body.data);
  const [roaming, sms] = await Promise.all([
    roamingPeriods(caseId(req), body.data.target, body.data.range),
    smsAnalysis(caseId(req), body.data.target, body.data.range),
  ]);
  AppResponse.ok(res, 'Roaming periods & SMS', { roaming, sms });
}

export async function importTowerMaster(req: Request, res: Response) {
  const { csv } = req.body as { csv?: string };
  if (!csv || typeof csv !== 'string') {
    throw AppError.badRequest(400, 'csv field (raw CSV text) is required');
  }
  await audit.record({
    action: 'WRITE',
    actorType: 'USER',
    outcome: 'SUCCESS',
    userId: userId(req),
    caseId: caseId(req),
    resourceType: 'cell_tower',
    metadata: { bytes: csv.length },
  });
  // Moving a tower changes where every case's calls appear, so that needs a supervisor or the station head.
  const result = await importCellTowersFromCsv(csv, { mayReplace: leadsStation(sessionUser(req).role) });
  AppResponse.created(res, 'Cell towers imported', result);
}
