import type { Metadata } from 'next';
import { FileWarning } from 'lucide-react';
import { PageFrame } from '@/components/app-shell/page-frame';
import { OutsideChanges } from '@/features/security/components/outside/outside-changes';
import { RecordingStateCard } from '@/features/security/components/outside/recording-state';

export const metadata: Metadata = { title: 'Outside changes' };

export default function OutsideChangesPage() {
  return (
    <PageFrame title="Outside changes" description="What was changed without this application, and which account is recorded for it." icon={FileWarning}>
      <RecordingStateCard />
      <OutsideChanges />
    </PageFrame>
  );
}
