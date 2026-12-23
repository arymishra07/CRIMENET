import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/rbac/require-permission';

/** For the station head and the cyber security head. */
export default function StationLayout({ children }: { children: ReactNode }) {
  return <RequirePermission resource="signInSecurity">{children}</RequirePermission>;
}
