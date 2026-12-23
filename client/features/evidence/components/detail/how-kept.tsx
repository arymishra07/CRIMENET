import type { HowKept } from '../../api/file';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const at = (time: string | null) => (time ? when.format(new Date(time)) : 'an unknown time');

const SCAN: Record<HowKept['scan']['state'], string> = {
  CLEAN: 'Nothing was found.',
  QUARANTINED: 'The scanner flagged this file. It stays apart and nobody can open it.',
  TOO_LARGE_FOR_SCANNER: 'Not possible: the file is larger than the scanner takes.',
  PENDING_SCAN: 'Not done yet.',
  SCAN_UNAVAILABLE: 'Not done yet: no scanner could be asked.',
  ERROR: 'Not done yet: the scanner could not check the file.',
};
const ORIGINAL: Record<HowKept['original']['state'], (keptAt: string | null) => string> = {
  KEPT: (keptAt) => `Kept unchanged since ${at(keptAt)}. Nothing works on it.`,
  WAITS: () => 'Not made yet. The file waits apart, as it came in, until a virus scan has cleared it.',
  DIFFERS: () => 'Not made: something else was found in its place. The file that came in is still there, and nothing uses either of them.',
  STORED_BEFORE: () => 'Stored before this check existed. It is where it has always been.',
};
const WORKING: Record<HowKept['working']['state'], (working: HowKept['working']) => string> = {
  MADE: ({ madeAt, fromOriginal }) => `Made on ${at(madeAt)} from ${fromOriginal ? 'the original' : 'the file as it came in, because no virus scan has cleared it'}. Everything that reads the file reads this copy.`,
  NOT_MADE: () => 'None yet. It is made from the original when something first reads the file.',
  REMOVED: () => 'None at the moment. It was removed, and is made again from the original when something reads the file.',
  TOO_LARGE: () => 'Not stored, because the recording is large. Each time it is read, a temporary copy is made and compared first.',
};

function Compared({ comparedAt, matches, never }: { comparedAt: string | null; matches: boolean | null; never?: string }) {
  if (matches === null) return never ? <span className="block text-muted-foreground">{never}</span> : null;
  return matches
    ? <span className="block text-muted-foreground">Last compared on {at(comparedAt)}: the same as received.</span>
    : <span className="block text-destructive">Last compared on {at(comparedAt)}: NOT the file that was received.</span>;
}

/** The way of one file, step by step, and when each copy was last held against what was received. */
export function KeptSteps({ kept }: { kept: HowKept }) {
  const { received, scan, original, working } = kept;
  return (
    <ol className="space-y-2 text-sm">
      <li><span className="font-medium">Received</span><span className="block">{at(received.at)}{received.by ? `, by ${received.by}` : ''}</span></li>
      <li>
        <span className="font-medium">Virus check</span>
        <span className={`block ${scan.state === 'QUARANTINED' ? 'text-destructive' : ''}`}>{SCAN[scan.state]}{scan.scanner && ` Scanner: ${scan.scanner}`}</span>
      </li>
      <li>
        <span className="font-medium">Original</span>
        <span className={`block ${original.state === 'DIFFERS' ? 'text-destructive' : ''}`}>{ORIGINAL[original.state](original.keptAt)}</span>
        <Compared {...original} never="Not compared yet." />
      </li>
      <li>
        <span className="font-medium">Working copy</span>
        <span className="block">{WORKING[working.state](working)}</span>
        {working.state === 'MADE' && <Compared {...working} />}
      </li>
    </ol>
  );
}
