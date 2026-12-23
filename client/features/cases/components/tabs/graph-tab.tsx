'use client';

import Link from 'next/link';
import { LinkChart } from '@/features/link-chart/components/link-chart';

export function GraphTab({ caseId }: { caseId: string }) {
    return (
        <div className="space-y-2">
            <Link href={`/cases/${caseId}/graph`} className="text-sm text-primary underline">Open full screen</Link>
            <div className="h-[40rem] overflow-y-auto rounded-md border">
                <LinkChart caseId={caseId} />
            </div>
        </div>
    );
}
