'use client';

import { useEffect, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { useCan, usePermissions } from '@/lib/hooks/use-can';
import { ErrorState, LoadingState } from '@/features/cases/components/states';

/**
 * A page only some roles may open. Nothing inside is mounted, so nothing is asked of the
 * server, until the role is known; a role without the permission is shown the forbidden screen.
 */
export function RequirePermission({ resource, action = 'read', children }: { resource: string; action?: string; children: ReactNode }) {
  const router = useRouter();
  const { data, isPending, isError, refetch } = usePermissions();
  const allowed = useCan(resource, action);
  const refused = data !== undefined && !allowed;

  useEffect(() => {
    if (refused) router.replace('/forbidden');
  }, [refused, router]);

  if (allowed) return <>{children}</>;
  if (isPending) return <LoadingState label="Checking your access..." />;
  if (isError) return <ErrorState title="Your access could not be checked" onRetry={() => void refetch()} />;
  return null;
}
