import type { OutsideReport, OutsideSummary } from '../../api/outside-changes';

const zone = { timeZone: 'Asia/Kolkata' } as const;
const dayTime = new Intl.DateTimeFormat('en-GB', { ...zone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
const day = new Intl.DateTimeFormat('en-GB', { ...zone, day: 'numeric', month: 'short', year: 'numeric' });
const clock = new Intl.DateTimeFormat('en-GB', { ...zone, hour: '2-digit', minute: '2-digit' });

export const when = (iso: string) => `${dayTime.format(new Date(iso))} IST`;
/** "from 10:02 to 10:41 on 22 Dec 2026", or both days when there are two. */
export function between(from: string, to: string): string {
  const [a, b] = [new Date(from), new Date(to)];
  if (a.getTime() === 0) return `before ${clock.format(b)} on ${day.format(b)}`;
  return day.format(a) === day.format(b) ? `from ${clock.format(a)} to ${clock.format(b)} on ${day.format(b)}` : `from ${clock.format(a)} on ${day.format(a)} to ${clock.format(b)} on ${day.format(b)}`;
}

/** What it is about. */
export function titleOf(change: OutsideSummary): string {
  switch (change.kind) {
    case 'FILE': return change.found?.check === 'MISSING' ? 'A stored file is gone'
      : change.found?.changed === 'ROW' ? 'What the database says about a file was changed'
      : change.found?.changed === 'NOTHING' ? 'A stored file was written again, with the same content'
      : change.found?.changed ? 'A stored file was changed' : 'A stored file was written to, and could not be checked';
    case 'OBJECT': return 'Something in the file store was written or removed directly';
    case 'ROWS': return 'Rows in the database were changed';
    case 'PROTECTION': return 'The recording itself, or the accounts, were changed';
    default: return 'Records are missing';
  }
}

const list = (accounts: string[]) => (accounts.length < 2 ? accounts.join('') : `${accounts.slice(0, -1).join(', ')} and ${accounts.at(-1)}`);

/** The answer to "which account". It never says "who". */
export function answerOf(report: OutsideReport): { title: string; more: string } {
  const accounts = list([...new Set(report.named.map((act) => act.account).filter((account) => account !== null))]);
  switch (report.attribution) {
    case 'ACCOUNT_RECORDED':
      return { title: `The account ${accounts} is recorded for this change.`, more: `An account is not a person. The record cannot show who sat there.${report.named.some((act) => act.holder === 'UNLISTED') ? ' This account is not in the list of accounts.' : ''}` };
    case 'SEVERAL_ACCOUNTS':
      return { title: `Several accounts are recorded for that time: ${accounts}.`, more: 'The records do not show which of them made the change that is there now.' };
    case 'SHARED_ACCOUNT':
      return { title: `The account ${accounts} is recorded for this change, and it is a shared one.`, more: `More than one person or program can use the account ${accounts}, so it leads to nobody.` };
    case 'NOT_RECORDED':
      return { title: 'Not known. No record names an account.', more: 'It was done in a way that leaves no record, for example on the disk of the server itself.' };
    default:
      return { title: 'Not known. Records are missing for the time in which it can have happened.', more: 'The times without records are listed below.' };
  }
}

type Gap = OutsideReport['gaps'][number];
const SOURCES: Record<Gap['source'], string> = { FILES: 'the file store', DATABASE_LOG: 'the log of the database', DATABASE_ROWS: 'the rows of the database', COLLECTOR: 'any source' };
const REASONS: Record<Exclude<Gap['how'], 'LATE'>, string> = {
  SILENT: 'It wrote nothing, although it was asked to.', LOST: 'Its log was emptied, replaced or rewritten.', RESTARTED: 'It was started anew.',
  PROTECTION_OFF: 'The recording was switched off.', PROTECTION_CHANGED: 'The recording was changed.', AWAY: 'The recorder is not running.', NOT_SET_UP: 'Nothing was recorded yet.',
};
export const gapText = (gap: Gap): string => gap.how === 'LATE'
  ? `Read late: the recorder was away ${between(gap.from, gap.to)}, and read the logs of that time afterwards.`
  : `No records ${between(gap.from, gap.to)}, of ${SOURCES[gap.source]}. ${REASONS[gap.how]}`;

export function nextSteps(report: OutsideReport): string[] {
  if (report.kind !== 'FILE') return ['Do not undo anything yet. Keep the logs of that time.', 'Ask the holders of the accounts named here what was done, and whether it was planned.', 'Write down below what you found.'];
  return [
    'Do not repair, overwrite or delete anything. The file as it is now shows what was done.',
    'Keep a copy of the present file and of the logs of that time.',
    `Take the good copy from the backup${report.found?.recordedSha256 ? ' and make sure that it has the recorded fingerprint' : ''}.`,
    'Tell the officer in charge of the case, and ask the holder of any account named here.',
    'Once the good copy is back in its place, an administrator and the officer in charge both look here. Then the file opens again.',
  ];
}
