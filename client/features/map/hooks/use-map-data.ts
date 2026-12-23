/**
 * What the map draws. All requests go through /api/... which is passed on to the server. A refusal
 * is shown on the map and does not send the officer to another page.
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';

/** A cell of the grid. The figure weighs the incidents of the last 30 days by kind and age; it only picks the colour. */
export interface CrimeZoneScore {
  h3Index: string;
  offenseType: string | null;
  riskScore: number;
  band: 'GREEN' | 'AMBER' | 'RED';
  computedAt: string;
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
  /** Every located case that fits. More than are in `incidents` when only the newest were kept. */
  total: number;
  /** Cases the officer may open that have no place, and so can never be drawn. */
  withoutPlace: number;
  /** The first and the last located case, whatever period was asked for. */
  span: { first: string; last: string } | null;
}

export function useMapZones(offenseType: string) {
  return useQuery({
    queryKey: ['map-zones', offenseType],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/map/zones', { params: { query: offenseType ? { offenseType } : {} }, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<CrimeZoneScore[]>(result, Array.isArray);
    },
    staleTime: 30_000,
    retry: false,
  });
}

/** Without a period every located case is asked for, also those of years ago. */
export function useMapIncidents(query: { caseId?: string; from?: string; to?: string }) {
  return useQuery({
    queryKey: ['map-incidents', query],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/map/incidents', { params: { query }, headers: INLINE_ERRORS })) as ApiResult;
      return unwrap<MapIncidents>(result, (found) => Array.isArray(found.incidents));
    },
    placeholderData: keepPreviousData,
    staleTime: 60_000,
    retry: false,
  });
}
