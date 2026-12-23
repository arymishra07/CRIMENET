'use client';

import { useQuery } from '@tanstack/react-query';
import { fetchRecording, type RecordingState } from '../../api/outside-changes';
import { when } from './outside-words';

const SOURCES: Record<string, string> = { FILES: 'Log of the file store', DATABASE_LOG: 'Log of the database', DATABASE_ROWS: 'Rows of the database' };
const STATES: Record<string, string> = { LIVE: 'recorded', SILENT: 'silent, nothing arrives', OFF: 'switched off', NOT_SET_UP: 'not set up' };

function sharedText({ database, files }: RecordingState['accounts']): string | null {
  if (database === 'SEPARATE' && files === 'SEPARATE') return null;
  const where = database === files ? '' : database === 'SHARED' ? ' for the database' : ' for the file store';
  return `One shared account${where}: a direct change could not be traced to a person.`;
}

/** Whether a direct change would be recorded right now. */
export function RecordingStateCard() {
  const state = useQuery({ queryKey: ['recording-state'], queryFn: fetchRecording, retry: false });
  if (state.isPending) return <p role="status" className="text-sm">Loading...</p>;
  if (state.error) return <p role="alert" className="text-sm">Not known whether direct changes are recorded: {state.error.message}</p>;
  const { recorder, lastSignAt, sources, accounts, switchedOff, forwarding, files } = state.data;
  const shared = sharedText(accounts);
  const problems = [
    ...(shared ? [shared] : []),
    ...(recorder === 'NOT_SET_UP' ? ['The recorder was never started.'] : recorder === 'STOPPED' ? [`The recorder is not running.${lastSignAt ? ` Last sign of life: ${when(lastSignAt)}.` : ''}`] : []),
    ...(switchedOff.length > 0 ? [`Switched off in the database: ${switchedOff.join(', ')}.`] : []),
    ...(forwarding === 'FAILED' ? ['The copy to the second machine does not arrive.'] : []),
  ];
  return (
    <section aria-label="Recording" className="space-y-2 rounded-xl border p-4 text-sm">
      <h3 className="font-semibold">Is a direct change recorded?</h3>
      {problems.length > 0
        ? <ul className="space-y-1">{problems.map((problem) => <li key={problem} className="border-l-2 border-threat pl-3">{problem}</li>)}</ul>
        : <p>Yes, with an account for everybody.</p>}
      <ul className="text-muted-foreground">{Object.entries(sources).map(([name, value]) => <li key={name}>{SOURCES[name] ?? name}: {STATES[value] ?? value}</li>)}</ul>
      <p className="text-muted-foreground">
        Stored files checked again: {files.checked} of {files.stored}{files.oldestCheckAt ? `, the longest ago ${when(files.oldestCheckAt)}` : ''}.
        {files.notCheckable > 0 && ` ${files.notCheckable} could not be checked.`}{files.locked > 0 && ` ${files.locked} locked.`}
      </p>
    </section>
  );
}
