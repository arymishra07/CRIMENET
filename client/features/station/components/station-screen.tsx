'use client';

import { Building2 } from 'lucide-react';
import { PageFrame } from '@/components/app-shell/page-frame';
import { Button } from '@/components/ui/button';
import { ErrorState, LoadingState, Note, Panel } from '@/features/cases/components/states';
import { formatIST, humanise } from '@/features/cases/lib/format';
import { useCan } from '@/lib/hooks/use-can';
import { useStationLog } from '../api/station';
import { SignInAccounts } from './sign-in-accounts';
import { StationPosts } from './station-posts';

function Log() {
  const log = useStationLog(true);
  if (log.isPending) return <LoadingState label="Loading the log..." />;
  if (log.isError) return <ErrorState title="The log could not be loaded" message={log.error.message} onRetry={() => void log.refetch()} />;
  const entries = log.data.pages.flat();
  if (entries.length === 0) return <Note>Nothing is in the log yet.</Note>;
  return (
    <>
      <ul className="divide-y text-sm">
        {entries.map((entry) => (
          <li key={entry.seq} className="flex flex-wrap justify-between gap-x-4 py-2">
            <span>
              {entry.officer}: {humanise(entry.action)}{entry.account ? `, ${entry.account}` : ''}{entry.change ? `, ${entry.change}` : ''}
              {entry.aboutCase ? ' (in a case)' : ''}{entry.outcome === 'SUCCESS' ? '' : `. ${humanise(entry.outcome)}`}
            </span>
            <span className="text-muted-foreground">{formatIST(entry.at)}{entry.ipAddress ? `, from ${entry.ipAddress}` : ''}</span>
          </li>
        ))}
      </ul>
      {log.hasNextPage && <Button size="sm" variant="outline" disabled={log.isFetchingNextPage} onClick={() => void log.fetchNextPage()}>Older entries</Button>}
    </>
  );
}

/** The accounts of one station: for its cyber security head, and for its head, who also fills the posts. */
export function StationScreen() {
  const mayAppoint = useCan('appointment', 'read');
  const mayReadLog = useCan('stationLog', 'read');
  return (
    <PageFrame title="Station" description="Who can sign in at your station. Nothing here shows a case." icon={Building2}>
      <SignInAccounts />
      {mayAppoint && <StationPosts />}
      {mayReadLog && (
        <Panel title="Log of the station">
          <Note>What the accounts of your station did. It names no case, no file and no reason somebody typed.</Note>
          <Log />
        </Panel>
      )}
    </PageFrame>
  );
}
