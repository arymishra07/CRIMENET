'use client';

import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Note, Panel } from '@/features/cases/components/states';
import { useCan } from '@/lib/hooks/use-can';
import { useReferenceChecks, useReferences, type FieldCheck, type Reference } from '../../api/references';
import { mayProve } from '../../api/what-file';
import type { EvidenceItem } from '../vault/vault-grid';
import { AddReference } from './add-reference';
import { CompareWithReference } from './compare-with-reference';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

/** "Not covered" has a word of its own, so that it is never read as part of a match. */
function stateOf({ outcome, detail }: FieldCheck): { name: string; badge: 'default' | 'destructive' | 'secondary' | 'outline' } {
  if (detail.state === 'NOT_COVERED') return { name: 'Not covered', badge: 'outline' };
  if (outcome === 'SUPPORTED') return { name: detail.reference.test ? 'Matches (test)' : 'Matches', badge: 'default' };
  if (outcome === 'CONTRADICTED') return { name: detail.reference.test ? 'Differs (test)' : 'Differs', badge: 'destructive' };
  return { name: 'Not verified', badge: 'secondary' };
}

function Check({ check, nameOf }: { check: FieldCheck; nameOf: (id: string) => string }) {
  const { detail, scope, sources, run } = check;
  const subject = sources.find(({ role }) => role === 'SUBJECT')?.observation?.evidenceFileId;
  const state = stateOf(check);
  return (
    <li aria-label={`${scope.field}: ${state.name}`} className="space-y-1 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={state.badge}>{state.name}</Badge>
        <span className="font-medium">{scope.field}</span>
        <span className="break-all">{subject && nameOf(subject)}: <span className="font-mono">{detail.value}</span></span>
        {detail.referenceValue && <span>Reference: <span className="font-mono">{detail.referenceValue}</span></span>}
      </div>
      <p>{detail.says}</p>
      {check.firPart && <p className="border-l-2 border-attention pl-3">{check.firPart.note}</p>}
      {check.sourcesReplaced && <p role="status">Something this result rests on has changed since. It has to be compared again.</p>}
      {detail.reasons.length > 0 && <ul className="list-disc pl-5">{detail.reasons.map(({ code, text }) => <li key={code}>{text}</li>)}</ul>}
      <p>Next step: {check.nextStep}</p>
      <Note>
        {detail.reference.signer && `Signed by ${detail.reference.signer.name ?? 'a certificate without a name'}, issued by ${detail.reference.signer.issuer ?? 'an unnamed issuer'}. `}
        Compared {when.format(new Date(run.finishedAt))}.
      </Note>
    </li>
  );
}

function ReferenceItem({ caseId, reference, files, checks, mayCompare, nameOf }: {
  caseId: string; reference: Reference; files: EvidenceItem[]; checks: FieldCheck[]; mayCompare: boolean; nameOf: (id: string) => string;
}) {
  const [comparing, setComparing] = useState(false);
  return (
    <li aria-label={reference.fileName} className="space-y-2 py-4 text-sm first:pt-0 last:pb-0">
      <p className="break-all font-medium">{reference.fileName}</p>
      <p>
        From {reference.agency}, received {reference.receivedOn} ({reference.receivedHow}). Authorised by {reference.authorisedBy}, {reference.authorityReference}.
        {' '}Recorded by {reference.recordedBy}, {when.format(new Date(reference.recordedAt))}.
      </p>
      <p className="break-all font-mono text-xs">SHA-256 {reference.sha256}{reference.hashStatedByAgency && ' (the agency gave the same)'}</p>
      <ul aria-label="Covers" className="list-disc pl-5">
        {reference.covers.map(({ field, value, page, foundInFile }) => (
          <li key={field}>{field}: <span className="font-mono">{value}</span>{page && `, page ${page}`}{!foundInFile && ' (typed by an officer, not found in the text of the file)'}</li>
        ))}
      </ul>
      {checks.length > 0 && <ul aria-label="Results" className="divide-y border-t">{checks.map((check) => <Check key={check.id} check={check} nameOf={nameOf} />)}</ul>}
      {mayCompare && (comparing
        ? <CompareWithReference caseId={caseId} reference={reference} files={files} onClose={() => setComparing(false)} />
        : <Button size="sm" variant="outline" onClick={() => setComparing(true)}>Compare a file with this</Button>)}
    </li>
  );
}

/** Answers of agencies that officers brought in, what each covers, and files beside them. */
export function AuthorisedReferences({ caseId, files }: { caseId: string; files: EvidenceItem[] }) {
  const references = useReferences(caseId);
  const checks = useReferenceChecks(caseId);
  const mayWrite = useCan('case', 'update', caseId);
  const mayCompare = useCan('case', 'startCheck', caseId);
  const nameOf = (id: string) => files.find((file) => file.id === id)?.title ?? 'an older file';
  const limits = checks.data?.findings[0]?.detail.limits ?? [];
  return (
    <Panel title="Authorised references">
      <Note>An officer brings in the answer of an agency as a file. This system asks no agency and has no connection to one.</Note>
      {references.isPending ? <Note>Loading...</Note> : references.isError ? <Note>Authorised references could not be loaded.</Note> : (
        <>
          {references.data.length === 0 && <Note>No authorised references are recorded in this case.</Note>}
          {checks.isError && <Note>Earlier comparisons could not be loaded.</Note>}
          <ul className="divide-y">
            {references.data.map((reference) => (
              <ReferenceItem
                key={reference.evidenceFileId} caseId={caseId} reference={reference} files={files} mayCompare={mayCompare} nameOf={nameOf}
                checks={(checks.data?.findings ?? []).filter(({ detail }) => detail.reference.evidenceFileId === reference.evidenceFileId)}
              />
            ))}
          </ul>
          {limits.length > 0 && <ul className="list-disc pl-5 text-xs text-muted-foreground">{limits.map((limit) => <li key={limit}>{limit}</li>)}</ul>}
          {mayWrite && files.some(mayProve) && <AddReference caseId={caseId} files={files.filter(mayProve)} />}
        </>
      )}
    </Panel>
  );
}
