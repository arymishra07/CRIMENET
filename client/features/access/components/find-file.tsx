'use client';

import { useId, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { CasePicker } from '@/features/cases/components/case-picker';
import { searchOtherCases, type BlindHit, type Purpose, type SearchInput } from '../api/find';
import { inWords } from '../words';
import { RequestFileForm } from './request-file-form';

const PURPOSES: Purpose[] = [
  'ACTIVE_INVESTIGATION',
  'INTELLIGENCE_GATHERING',
  'COURT_PROCEEDINGS',
  'SUPERVISORY_REVIEW',
  'INTER_AGENCY_SHARING',
  'AUDIT',
];
const SHORTEST_SEARCH = 4;

/** One file that holds the words. Nothing of its content or names is known until access is given. */
function Hit({ hit, search }: { hit: BlindHit; search: SearchInput }) {
  const [asking, setAsking] = useState(false);
  const { from, to } = hit.yearRange;

  return (
    <li className="space-y-1 py-4 text-sm first:pt-0">
      <h3 className="text-base font-semibold">A file at {hit.originatingStationName}</h3>
      <p className="text-muted-foreground">
        {inWords(hit.offenceCategory)} case, {from === to ? from : `${from} to ${to}`}
        {hit.dutyDeskContact ? ` · duty desk ${hit.dutyDeskContact}` : ''}
      </p>
      {asking ? (
        <RequestFileForm
          evidenceFileId={hit.evidenceFileId}
          linkedCaseId={search.linkedCaseId}
          purposeCode={search.purposeCode}
        />
      ) : (
        <Button size="sm" variant="outline" onClick={() => setAsking(true)}>
          Ask for this file
        </Button>
      )}
    </li>
  );
}

export function FindFile() {
  const wordsId = useId();
  const [caseId, setCaseId] = useState('');
  const [purposeCode, setPurpose] = useState<Purpose>('ACTIVE_INVESTIGATION');
  const [words, setWords] = useState('');
  const search = useMutation({
    mutationFn: async (input: SearchInput) => ({ input, ...(await searchOtherCases(input)) }),
  });
  const ready = caseId !== '' && words.trim().length >= SHORTEST_SEARCH;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Search the files of cases you cannot open. You learn only that a file exists, where it is held and what kind of
        case it belongs to. Every search is recorded.
      </p>
      <form
        className="space-y-3 text-sm"
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) search.mutate({ query: words.trim(), purposeCode, linkedCaseId: caseId });
        }}
      >
        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <p className="font-medium">For your case</p>
            <CasePicker value={caseId} onChange={setCaseId} />
          </div>
          <div className="space-y-1">
            <p className="font-medium">Purpose</p>
            <NativeSelect
              aria-label="Purpose"
              value={purposeCode}
              onChange={(event) => setPurpose(event.target.value as Purpose)}
            >
              {PURPOSES.map((code) => (
                <NativeSelectOption key={code} value={code}>
                  {inWords(code)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        </div>
        <div className="space-y-1">
          <label htmlFor={wordsId} className="block font-medium">
            Words or number, exactly as written in the file
          </label>
          <div className="flex gap-2">
            <Input id={wordsId} value={words} onChange={(event) => setWords(event.target.value)} maxLength={500} />
            <Button type="submit" disabled={!ready || search.isPending}>
              {search.isPending ? 'Searching…' : 'Search'}
            </Button>
          </div>
        </div>
      </form>

      {search.isError && (
        <p role="alert" className="border-l-2 border-threat pl-3 text-sm">
          {search.error.message}
        </p>
      )}
      {search.data && (
        <section aria-label="Search results" className="space-y-2">
          <p role="status" className="text-sm text-muted-foreground">
            {search.data.hits.length === 0
              ? 'No file in another case holds those words.'
              : `${search.data.hits.length} ${search.data.hits.length === 1 ? 'file holds' : 'files hold'} those words.`}{' '}
            {search.data.budgetRemaining} searches left today.
          </p>
          <ul className="divide-y">
            {search.data.hits.map((hit) => (
              <Hit key={hit.evidenceFileId} hit={hit} search={search.data.input} />
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
