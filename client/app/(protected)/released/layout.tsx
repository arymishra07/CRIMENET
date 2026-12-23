import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/rbac/require-permission';

/** For public prosecutors only. */
export default function ReleasedLayout({ children }: { children: ReactNode }) {
  return <RequirePermission resource="releasedPackage">{children}</RequirePermission>;
}
