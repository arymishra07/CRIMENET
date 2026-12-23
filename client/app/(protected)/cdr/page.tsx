import { Suspense } from 'react';
import { CdrWorkspace } from '@/features/cdr/components/cdr-workspace';

export default function CdrPage() {
  return (
    <Suspense>
      <CdrWorkspace />
    </Suspense>
  );
}
