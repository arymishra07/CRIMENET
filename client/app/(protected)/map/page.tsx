import { Suspense } from 'react';
import { getSession } from '@/features/auth/lib/auth-server';
import { MapView } from '@/features/map/components/map-view';

export default async function MapPage() {
  // Page is protected by edge middleware, but session fetching ensures layout is correct
  await getSession();

  return (
    <div className="-m-4 flex min-h-[calc(100dvh-3.5rem)] flex-col gap-4 p-4 md:-m-6 md:h-[calc(100dvh-3.5rem)] md:p-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">Map</h1>
        <p className="text-sm text-muted-foreground">Where the incidents recorded in your cases happened.</p>
      </header>

      <div className="flex min-h-[500px] flex-1 flex-col [&>*]:flex-1">
        <Suspense>
          <MapView />
        </Suspense>
      </div>
    </div>
  );
}
