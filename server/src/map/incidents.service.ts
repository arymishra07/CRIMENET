/**
 * Located incidents for the map: one point per case that records coordinates, limited to
 * the cases the caller may open.
 */
import prisma from '../lib/db.js';
import type { Prisma } from '../generated/prisma/client.js';
import { buildCaseScope, type CaseUser } from '../auth/case-access.service.js';
import { decoyIds, notDecoy } from '../dlp/tripwire-scope.js';

/** More points than the map can usefully draw; the newest are kept. */
export const INCIDENT_LIMIT = 2000;

export interface IncidentFilters {
  /** One case only. The caller's case scope still decides whether it may be seen. */
  caseId?: string;
  from?: Date;
  to?: Date;
  offenseType?: string;
  policeStationId?: string;
}

export interface MapIncident {
  id: string;
  caseId: string;
  caseNumber: string;
  offenseType: string;
  status: string;
  lat: number;
  lng: number;
  occurredAt: string;
}

export interface MapIncidents {
  incidents: MapIncident[];
  /** Every located case that fits. More than are in `incidents` when the newest were kept only. */
  total: number;
  /** Cases the caller may open that have no place, and so can never be drawn. */
  withoutPlace: number;
  /** The first and the last located case the caller may open, whatever period was asked for. */
  span: { first: string; last: string } | null;
}

export async function listIncidents(user: CaseUser, filters: IncidentFilters): Promise<MapIncidents> {
  const scope: Prisma.CaseWhereInput = await buildCaseScope(user);
  const { caseId, from, to, offenseType, policeStationId } = filters;
  const decoys = await decoyIds('CASE');
  // The scope is a separate AND term so that no filter can widen it.
  const open = [scope, ...(caseId ? [{ id: caseId }] : []), notDecoy(decoys)];
  const located = { latitude: { not: null }, longitude: { not: null } };
  const wanted: Prisma.CaseWhereInput = { AND: [scope, { ...located, occurredAt: { gte: from, lte: to }, offenseType, policeStationId }, ...open.slice(1)] };
  const [rows, withoutPlace, ends] = await Promise.all([
    prisma.case.findMany({
      where: wanted,
      select: {
        id: true, firNumber: true, firYear: true, offenseType: true, status: true,
        latitude: true, longitude: true, occurredAt: true,
      },
      orderBy: { occurredAt: 'desc' },
      take: INCIDENT_LIMIT,
    }),
    prisma.case.count({ where: { AND: [...open, { OR: [{ latitude: null }, { longitude: null }] }] } }),
    prisma.case.aggregate({ where: { AND: [...open, located] }, _min: { occurredAt: true }, _max: { occurredAt: true } }),
  ]);
  const { _min: { occurredAt: first }, _max: { occurredAt: last } } = ends;

  return {
    incidents: rows.flatMap(toIncident),
    total: rows.length < INCIDENT_LIMIT ? rows.length : await prisma.case.count({ where: wanted }),
    withoutPlace,
    span: first && last ? { first: first.toISOString(), last: last.toISOString() } : null,
  };
}

type LocatedRow = Pick<Prisma.CaseGetPayload<object>, 'id' | 'firNumber' | 'firYear' | 'offenseType' | 'status' | 'latitude' | 'longitude' | 'occurredAt'>;

function toIncident(row: LocatedRow): MapIncident[] {
  return (
    row.latitude === null || row.longitude === null
      ? []
      : [{
          id: row.id,
          caseId: row.id,
          caseNumber: `${row.firNumber}/${row.firYear}`,
          offenseType: row.offenseType,
          status: row.status,
          lat: row.latitude,
          lng: row.longitude,
          occurredAt: row.occurredAt.toISOString(),
        }]
  );
}
