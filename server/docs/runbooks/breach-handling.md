# Breach Handling

Reference: DPDP Rules 2025.

1. **Detection**: Identify the source (Grafana alerts, audit log anomalies).
2. **Containment**:
   - Turn on EGRESS_MODE = 'airgapped' in `env.ts`.
   - Revoke all active sessions: `UPDATE session SET "expiresAt" = NOW();`
3. **Investigation**:
   - Use OpenTelemetry traces to find the entry point.
   - Query `auditLog` where `action = 'EXPORT'`.
4. **Reporting**: Follow `incident-response.md` for 72-hour DPB reporting.
