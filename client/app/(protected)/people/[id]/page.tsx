'use client';

import { use } from 'react';
import { People360Profile } from '@/features/people/components/people-360-profile';

export default function PersonProfilePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);

  return (
    <div className="flex-1 overflow-y-auto bg-muted/20">
      <People360Profile personId={id} />
    </div>
  );
}
