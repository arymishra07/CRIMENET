"use client";

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ownPage } from '@/components/app-shell/nav-items';
import { useCan, usePermissions } from '@/lib/hooks/use-can';
import { useDashboardSummary } from '@/features/dashboard/api/use-dashboard-summary';
import { HomeScreen } from '@/features/dashboard/components/home-screen';

export default function HomePage() {
    const { data, isPending, error, refetch } = useDashboardSummary();
    const permissions = usePermissions();
    const router = useRouter();
    const own = ownPage(Array.isArray(permissions.data) ? permissions.data : []);
    const mayRegister = useCan('case', 'create');

    useEffect(() => {
        if (own) router.replace(own);
    }, [own, router]);

    if (isPending || permissions.isPending || own) return <p role="status">Loading your home screen...</p>;
    if (error || !data) {
        return (
            <div role="alert" className="space-y-2">
                <p className="text-destructive">Your home screen could not be loaded.</p>
                <button type="button" className="underline" onClick={() => void refetch()}>Try again</button>
            </div>
        );
    }
    return <HomeScreen summary={data} mayRegister={mayRegister} />;
}
