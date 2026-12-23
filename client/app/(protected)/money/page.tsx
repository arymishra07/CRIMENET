import { Suspense } from 'react';
import { MoneyWorkspace } from '@/features/money/components/money-workspace';

export default function MoneyPage() {
  return (
    <Suspense>
      <MoneyWorkspace />
    </Suspense>
  );
}
