import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/rbac/require-permission';

/** Accounts and invitations are the administrator's alone. */
export default function AdminUsersLayout({ children }: { children: ReactNode }) {
  return <RequirePermission resource="userManagement">{children}</RequirePermission>;
}
