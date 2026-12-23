'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Note, Panel } from '@/features/cases/components/states';
import { useAmountChecks, type AmountCheck } from '../../api/amount-checks';
import { useEvidenceDetail } from '../../api/file';
import { useSecondOfficer } from '../../api/second-officer';
import { useCan } from '@/lib/hooks/use-can';
import { FileSheet } from '../detail/file-sheet';
import type { EvidenceItem } from '../vault/vault-grid';
import { Check } from './check';
import { CompareForm } from './compare-form';
import { titleOf, type Place } from './names';
import { Waiting } from './waiting';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
/** A file that is older than the ones listed on the page. */
function UnlistedFile({ place, onClose }: { place: Place; onClose: () => void }) {
  const { data, error } = useEvidenceDetail(place.id);
  if (error) return <p role="alert" className="text-sm text-destructive">{error.message}</p>;
  if (!data) return null;
  const { originalFileName: title, uploadedAt } = data.evidence;
  return <FileSheet file={{ id: place.id, title, uploadedAt }} page={place.page} onClose={onClose} />;
}

/** The result as read, and beside it the one that rests on what an officer says a paper reads. */
function pairs(findings: AmountCheck[]): Array<{ check: AmountCheck; corrected?: AmountCheck }> {
  const corrected = new Map(findings.filter(({ basis }) => basis === 'WITH_CORRECTION').map((check) => [check.run.topic, check]));
  const asRead = findings.filter(({ basis }) => basis !== 'WITH_CORRECTION').map((check) => {
    const beside = corrected.get(`${check.run.topic}:corrected`);
    if (beside) corrected.delete(beside.run.topic);
    return { check, corrected: beside };
  });
  return [...[...corrected.values()].map((check) => ({ check })), ...asRead];
}

/** What exact comparisons of sums in the files of the case gave, what officers decided, and a form for a new one. */
export function AmountChecks({ caseId, files, papers }: { caseId: string; files: EvidenceItem[]; papers: EvidenceItem[] }) {
  const mayCompare = useCan('case', 'startCheck', caseId);
  const [comparing, setComparing] = useState(false);
  const checks = useAmountChecks(caseId);
  const second = useSecondOfficer(caseId);
  const [open, setOpen] = useState<Place | null>(null);
  const listed = new Map(files.map((file) => [file.id, file]));
  const nameOf = (id: string) => listed.get(id)?.title ?? 'an older file';
  const close = () => setOpen(null);
  const { findings = [], failedChecks = [], total = 0 } = checks.data ?? {};
  const show = { caseId, files, papers, officerId: second.data?.askedBy, nameOf, onOpen: setOpen };
  const standing = (second.data?.corrections ?? []).filter(({ standing: state }) => state === 'STANDS' || state === 'OUTDATED');

  return (
    <Panel
      title="Amount checks"
      meta={mayCompare && (
        <Button size="sm" variant="outline" aria-expanded={comparing} onClick={() => setComparing((v) => !v)}>{comparing ? 'Close comparison' : 'Compare two files'}</Button>
      )}
    >
      {mayCompare && comparing && <CompareForm caseId={caseId} papers={papers} />}
      {!checks.isError && <Waiting caseId={caseId} query={second} nameOf={nameOf} onOpen={setOpen} />}
      {checks.isPending ? <Note>Loading...</Note> : checks.isError ? <Note>Amount checks could not be loaded.</Note> : (
        <>
          {findings.length > 0 && <Note>A result says whether sums in these files agree. It does not say why they differ or who is responsible.</Note>}
          {total > findings.length && <Note>Showing the newest {findings.length} of {total}.</Note>}
          {findings.length === 0 && failedChecks.length === 0 && <Note>No amounts have been compared in this case.</Note>}
          {failedChecks.map(({ id, error, finishedAt }) => (
            <p key={id} className="text-sm">A comparison broke off on {when.format(new Date(finishedAt))} and gave no result: {error}</p>
          ))}
          <ul className="divide-y">
            {pairs(findings).map(({ check, corrected }) => (
              <li key={check.id} className="py-4 text-sm first:pt-0 last:pb-0">
                {corrected ? (
                  <div className="grid gap-6 lg:grid-cols-2">
                    <section aria-label={`${titleOf(check)}, as read`} className="min-w-0 space-y-3">
                      <h4 className="font-medium text-muted-foreground">As read from the papers</h4>
                      <Check check={check} corrections={standing} {...show} />
                    </section>
                    <section aria-label={`${titleOf(check)}, with the officer's correction`} className="min-w-0 space-y-3 border-t pt-4 lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0">
                      <h4 className="font-medium text-muted-foreground">With the officer&apos;s correction</h4>
                      <Check check={corrected} corrections={standing} {...show} />
                    </section>
                  </div>
                ) : <Check check={check} corrections={standing} {...show} />}
              </li>
            ))}
          </ul>
        </>
      )}
      {open && !listed.has(open.id) ? <UnlistedFile place={open} onClose={close} /> : <FileSheet file={open ? listed.get(open.id)! : null} page={open?.page} onClose={close} />}
    </Panel>
  );
}
