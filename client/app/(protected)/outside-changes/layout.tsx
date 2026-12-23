import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/rbac/require-permission';

/** For the leads of the station, its cyber security head, the administrator and the auditor. */
export default function OutsideChangesLayout({ children }: { children: ReactNode }) {
  return <RequirePermission resource="outsideChange">{children}</RequirePermission>;
}
