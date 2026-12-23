import type { ReactNode } from 'react';
import { RequirePermission } from '@/components/rbac/require-permission';

/** For accounts that only upload. Officers of a case add files on the page of the case. */
export default function UploadsLayout({ children }: { children: ReactNode }) {
  return <RequirePermission resource="uploadReceipt">{children}</RequirePermission>;
}
