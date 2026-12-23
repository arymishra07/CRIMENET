/** Which alerts one account's recent activity calls for. */
export interface Activity {
  denialsLast5m: number;
  exportsLast5m: number;
  exportsLast30d: number;
}

export interface ThreatAlert {
  kind: 'REPEATED_DENIALS' | 'BULK_EXPORT';
  severity: 'HIGH' | 'CRITICAL';
  evidence: Record<string, number | string>;
}

export const LIMITS = { denialsIn5m: 5, exportsIn5m: 10, exportsIn30d: 50 };

export function threatAlerts(a: Activity): ThreatAlert[] {
  const alerts: ThreatAlert[] = [];
  if (a.denialsLast5m >= LIMITS.denialsIn5m) {
    alerts.push({ kind: 'REPEATED_DENIALS', severity: 'HIGH', evidence: { recentDenials: a.denialsLast5m, timeframe: '5m' } });
  }
  if (a.exportsLast5m >= LIMITS.exportsIn5m) {
    alerts.push({ kind: 'BULK_EXPORT', severity: 'CRITICAL', evidence: { recentExports: a.exportsLast5m, timeframe: '5m' } });
  } else if (a.exportsLast30d > LIMITS.exportsIn30d) {
    alerts.push({ kind: 'BULK_EXPORT', severity: 'HIGH', evidence: { recentExports: a.exportsLast30d, timeframe: '30d' } });
  }
  return alerts;
}
