'use client';

import { useRouter } from 'next/navigation';
import { PageFrame } from '@/components/app-shell/page-frame';
import { CasePicker } from '@/features/cases/components/case-picker';

export default function GraphPickerPage() {
  const router = useRouter();

  return (
    <PageFrame title="Link chart" description="The calls, money and people of one case, drawn as a chart. Choose a case to open it.">
      <div className="max-w-sm">
        <CasePicker value="" onChange={(caseId) => caseId && router.push(`/cases/${caseId}/graph`)} />
      </div>
    </PageFrame>
  );
}
