'use client';

import { ReactNode } from 'react';
import { useCan } from '@/lib/hooks/use-can';

interface CanAccessProps {
  resource: string;
  action?: string;
  caseId?: string;
  fallback?: ReactNode;
  children: ReactNode;
}

export function CanAccess({ resource, action = 'read', caseId, fallback = null, children }: CanAccessProps) {
  const allowed = useCan(resource, action, caseId);

  if (!allowed) {
    return fallback;
  }

  return <>{children}</>;
}
