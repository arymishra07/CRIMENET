'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ErrorState, LoadingState, Note } from '@/features/cases/components/states';
import { FileSheet } from '@/features/evidence/components/detail/file-sheet';
import { useChart } from '@/features/link-chart/api/use-chart';
import type { CaseChartData } from '@/features/link-chart/types';
import { InferredMark } from '@/features/people/components/inferred-mark';
import { unidentified } from '@/features/people/lib/identity';
import { fetchCandidate, type CandidateDetail, type CandidateSide } from '../api/candidate';
import { compare, filesFor, identifiers, MATCH_METHODS, reasons } from '../lib/compare';

type EvidenceRef = CaseChartData['evidence'][number];

const percent = (score: number) => `${(score * 100).toFixed(1)}%`;

interface SideProps {
  heading: string;
  side: CandidateSide;
  chart: ReturnType<typeof useChart>;
  onOpen: (file: EvidenceRef) => void;
}

function Files({ side, chart, onOpen }: Omit<SideProps, 'heading'>) {
  if (chart.isPending) return <p className="text-xs text-muted-foreground">Looking for the files...</p>;
  if (!chart.data) {
    return (
      <p role="alert" className="text-xs text-destructive">
        The files could not be loaded.{' '}
        <button type="button" className="underline" onClick={() => void chart.refetch()}>Try again</button>
      </p>
    );
  }
  const { listed, others } = filesFor(side, chart.data);
  if (listed.length === 0 && others === 0) {
    return <p className="text-xs text-muted-foreground">No file on this case names this record.</p>;
  }
  return (
    <>
      <ul className="space-y-1">
        {listed.map((file) => (
          <li key={file.id}>
            <button type="button" className="break-all text-left text-primary underline" onClick={() => onOpen(file)}>
              {file.fileName}
            </button>
          </li>
        ))}
      </ul>
      {others > 0 && (
        <p className="text-xs text-muted-foreground">
          {others === 1 ? '1 file is' : `${others} files are`} not part of this case and not listed.
        </p>
      )}
    </>
  );
}

function Side({ heading, side, chart, onOpen }: SideProps) {
  const hidden = side.isRedacted === true;
  const held = identifiers(side);
  const value = (values: string[]) => (hidden ? 'Withheld' : values.join(', ') || 'None recorded');
  const rows: Array<[string, string]> = [
    ['Aliases', value(side.aliases)],
    ['Date of birth', hidden ? 'Withheld' : (side.dateOfBirth?.slice(0, 10) ?? 'Not recorded')],
    ['Gender', side.gender ?? 'Not recorded'],
    ['Cases you can read', String(new Set(side.caseLinks.map((link) => link.caseId)).size)],
    ['Phones', value(held.phones)],
    ['Bank accounts', value(held.accounts)],
    ['Vehicles', value(held.vehicles)],
    ['Confirmed faces', String(side.faceEmbeddings.length)],
  ];
  return (
    <section aria-label={heading} className="min-w-0 space-y-3 rounded-lg border p-4">
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground">{heading}</p>
        <h4 className="font-semibold break-words">
          {hidden ? 'Protected identity (withheld)' : (side.fullName ?? unidentified(side.id))}
        </h4>
        <InferredMark source={side.identitySource} />
      </div>
      <dl className="space-y-1">
        {rows.map(([label, text]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="shrink-0 text-muted-foreground">{label}</dt>
            <dd className="min-w-0 break-words text-right">{text}</dd>
          </div>
        ))}
      </dl>
      <div className="space-y-1">
        <p className="font-medium">Source files</p>
        <Files side={side} chart={chart} onOpen={onOpen} />
      </div>
    </section>
  );
}

function Signals({ detail }: { detail: CandidateDetail }) {
  const a = detail.sourcePerson!;
  const b = detail.candidatePerson!;
  const { same, differs } = compare(a, b);
  const why = detail.explanation;
  return (
    <div className="space-y-2 rounded-lg bg-muted/50 p-3">
      <p className="font-medium">Why they were matched</p>
      <p className="text-xs text-muted-foreground">The scores are rules of thumb, not measured accuracy.</p>
      <ul className="list-disc pl-5">
        <li>{detail.matchMethod ? MATCH_METHODS[detail.matchMethod] : 'Method not recorded'}</li>
        <li>{detail.confidenceScore === null ? 'Match score not recorded' : `Match score ${percent(detail.confidenceScore)}`}</li>
        {why?.fuzzyScore !== undefined && <li>Name similarity {percent(why.fuzzyScore)}</li>}
        {why && reasons(why).map((reason) => <li key={reason}>{reason}</li>)}
      </ul>
      {a.isRedacted || b.isRedacted ? (
        <p>
          One record is protected, so names and identifiers are not compared here. The other name is withheld as well: the two are nearly the same.
          To compare them, open the name on the People tab first.
        </p>
      ) : (
        <>
          <p>
            <span className="font-medium">Same on both: </span>
            {same.length > 0 ? same.join('; ') : 'nothing that either record states'}
          </p>
          {differs.length > 0 && (
            <p className="text-attention">
              <span className="font-medium">Different: </span>
              {differs.join('; ')}
            </p>
          )}
        </>
      )}
    </div>
  );
}

interface ERSideBySideProps {
  candidateId: string;
  caseId: string;
  busy: boolean;
  onDecide: (decision: 'confirm' | 'reject', reason: string) => void;
  onClose: () => void;
}

/** Both records, what matched and where each came from, before anyone says they are one person. */
export function ERSideBySide({ candidateId, caseId, busy, onDecide, onClose }: ERSideBySideProps) {
  const detail = useQuery({
    queryKey: ['entity-resolution', 'candidate', candidateId],
    queryFn: () => fetchCandidate(candidateId),
    retry: false,
  });
  const chart = useChart(caseId);
  const [reason, setReason] = useState('');
  const [file, setFile] = useState<EvidenceRef | null>(null);

  if (detail.isPending) return <LoadingState label="Loading both records..." />;
  if (!detail.data) {
    return (
      <ErrorState
        title="The two records could not be loaded"
        message={detail.error?.message}
        onRetry={() => void detail.refetch()}
      />
    );
  }

  const given = reason.trim();
  return (
    <div className="space-y-4 text-sm">
      <div className="grid gap-3 md:grid-cols-2">
        <Side heading="Record to be merged away" side={detail.data.sourcePerson!} chart={chart} onOpen={setFile} />
        <Side heading="Record to be kept" side={detail.data.candidatePerson!} chart={chart} onOpen={setFile} />
      </div>
      <Signals detail={detail.data} />
      <div className="space-y-1">
        <label htmlFor={`reason-${candidateId}`} className="font-medium">Reason for the decision</label>
        <Textarea id={`reason-${candidateId}`} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        <Note>A reason is kept with the decision. A supervisor can undo a merge from the merge history on the profile.</Note>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button disabled={!given || busy} onClick={() => onDecide('confirm', given)}>Merge these two records</Button>
        <Button variant="outline" disabled={!given || busy} onClick={() => onDecide('reject', given)}>Not the same person</Button>
        <Button variant="ghost" onClick={onClose}>Close without deciding</Button>
      </div>
      <FileSheet file={file && { id: file.id, title: file.fileName, uploadedAt: file.uploadedAt }} page={null} onClose={() => setFile(null)} />
    </div>
  );
}
