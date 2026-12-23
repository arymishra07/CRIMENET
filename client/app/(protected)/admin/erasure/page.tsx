import { PageFrame } from '@/components/app-shell/page-frame';
import { ErasureRequests } from '@/features/admin/components/erasure-requests';

export default function ErasurePage() {
  return (
    <PageFrame title="Erasure requests" description="Court orders to erase a case: who asked, who approved, and what an erasure would touch.">
      <ErasureRequests />
    </PageFrame>
  );
}
