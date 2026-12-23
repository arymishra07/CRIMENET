'use client';

import { use } from 'react';
import Link from 'next/link';
import { LinkChart } from '@/features/link-chart/components/link-chart';

export default function CaseLinkChartPage({ params }: { params: Promise<{ caseId: string }> }) {
    const { caseId } = use(params);
    return (
        <div className="-m-4 flex h-[calc(100dvh-3.5rem)] flex-col overflow-hidden bg-background md:-m-6">
            <div className="flex items-baseline gap-3 border-b px-3 py-2">
                <h1 className="text-lg font-semibold">Link chart</h1>
                <Link href={`/cases/${caseId}`} className="text-sm text-primary underline">Back to the case</Link>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto">
                <LinkChart caseId={caseId} />
            </div>
        </div>
    );
}
