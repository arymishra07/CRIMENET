/**
 * Named OpenAPI component schemas + the typed routes that use them.
 *
 * Without named components `openapi.json` had an empty `components.schemas`, so the client's
 * generated `components['schemas']` was `never` (root cause of most client type errors).
 * Response bodies follow the AppResponse envelope: `{ success, message, data }`.
 */
import { z } from 'zod';
import type { OpenAPIRegistry } from '@asteasolutions/zod-to-openapi';
import './setup.js';
import { dashboardSummaryResponseSchema } from '../dashboard/dashboard.schemas.js';
import { auditStatsSchema } from '../audit/audit-stats.schemas.js';

function envelope<T extends z.ZodType>(data: T) {
  return z.object({ success: z.boolean(), message: z.string(), data });
}

export function registerComponents(registry: OpenAPIRegistry): void {
  const DashboardSummary = registry.register('DashboardSummary', dashboardSummaryResponseSchema);
  const AuditStats = registry.register('AuditStats', auditStatsSchema);

  registry.registerPath({
    method: 'get',
    path: '/api/dashboard/summary',
    request: {},
    responses: {
      200: { description: 'Role-specific dashboard summary', content: { 'application/json': { schema: envelope(DashboardSummary) } } },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/api/audit/stats',
    responses: {
      200: { description: 'Audit dashboard statistics', content: { 'application/json': { schema: envelope(AuditStats) } } },
    },
  });
}
