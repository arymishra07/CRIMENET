# Role-Aware Dashboard

The Sentinel UI operations console `/home` routes authenticated users to different sub-dashboards based on their `Role` (defined in the `User` schema).

## Dashboard Aggregation
- **Endpoint**: `GET /api/dashboard/summary?scope=me|station|org`
- **Cache**: 30-second TTL in-memory cache to prevent frequent database hammering during operations, reducing impact on the `AuditLog` read paths.
- **Audit**: Accessed dashboard summaries are logged as `AuditAction.READ` events over the `dashboard` resource.

## Roles
1. **INSPECTOR** (`inspector-dashboard.tsx`): Focuses on their actively assigned cases. Includes open cases with "evidence readiness" visualization, pending access requests (for cross-scoped resources), and a queue of the latest group notices (e.g., when someone cross-queries a case they own).
2. **SUPERVISOR** (`supervisor-dashboard.tsx`): Focuses on team caseloads and access request management. Includes a pending approvals queue with SLA timers and urgency coloring. Also shows active and stalled team cases, and metrics for export/warrant approvals awaiting action.
3. **AUDITOR** (`audit-dashboard.tsx`): Focuses entirely on security posture and system integrity. **This view strictly omits all case content (e.g. titles, identities, evidence IDs).** It renders active alerts by severity, tripwire hits, break-glass accesses, and external ledger checkpoint synchronization statuses.
4. **ADMIN** (`admin-dashboard.tsx`): Focuses on system health and infrastructure configuration. Shows user adoption metrics (MFA active rate), pending invites, queue depths, provider connection statuses, vector/graph drift thresholds, and database backup routines.

## Testing
- **Server**: Enforced via `dashboard.test.ts` to ensure data isolation. Mocked without touching the DB to enforce offline execution.
- **Client**: Enforced via `dashboards.test.tsx` verifying that a 0-state system correctly mounts the `EmptyState` component for all roles to prevent awkward blank screens.
