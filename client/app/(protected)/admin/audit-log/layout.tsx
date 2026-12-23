import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/rbac/require-permission';

/** Administrators and audit loggers only: `audit:read` is held by those two roles. */
export default function AuditLogLayout({ children }: { children: ReactNode }) {
  return <RequirePermission resource="audit">{children}</RequirePermission>;
}
