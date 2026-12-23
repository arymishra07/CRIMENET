import { PageFrame } from '@/components/app-shell/page-frame';
import { LedgerExplorer } from '@/features/security/components/ledger/ledger-explorer';

export default function LedgerPage() {
  return (
    <PageFrame title="Ledger" description="Fingerprints of evidence and decisions, kept so that later changes can be detected.">
      <LedgerExplorer />
    </PageFrame>
  );
}
