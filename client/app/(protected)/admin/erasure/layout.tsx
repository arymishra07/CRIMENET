import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/rbac/require-permission';

/** Whoever may approve an erasure: administrators, and supervisors and station heads for the cases they answer for. */
export default function ErasureLayout({ children }: { children: ReactNode }) {
  return <RequirePermission resource="erasure" action="approve">{children}</RequirePermission>;
}
