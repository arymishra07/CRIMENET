import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/rbac/require-permission';

export default function SecondReaderLayout({ children }: { children: ReactNode }) {
  return <RequirePermission resource="system" action="config">{children}</RequirePermission>;
}
