import { ShieldCheck } from 'lucide-react';
import { PageFrame } from '@/components/app-shell/page-frame';
import { ExportVerifier } from '@/features/evidence/components/integrity/export-verifier';

export default function VerifyPage() {
  return (
    <PageFrame title="Verify a file" description="Check that an export package is the one this system signed, and that no file in it changed." icon={ShieldCheck}>
      <ExportVerifier />
    </PageFrame>
  );
}
