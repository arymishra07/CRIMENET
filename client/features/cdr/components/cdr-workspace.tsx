'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { PhoneCall, Smartphone } from 'lucide-react';
import { PageFrame } from '@/components/app-shell/page-frame';
import { CaseBar, PickCaseHint } from '@/components/app-shell/pick-case-hint';
import { SourceSheet } from '@/components/record-source';
import { DayField } from '@/components/records/day-field';
import { Button } from '@/components/ui/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CasePicker } from '@/features/cases/components/case-picker';
import { ErrorState } from '@/features/cases/components/states';
import { useAddress } from '@/lib/hooks/use-address';
import { useCaseNumbers, type NumberRow, type Page } from '../api/use-cdr';
import type { Choose, Get } from '../lib/choices';
import { CallList } from './call-list';
import { Bursts, Circles, Conferences, Contacts, Days, Handsets, Hours, Places, type AskProps } from './number-answers';
import { LeftOut, NumbersTable } from './numbers-table';
import { TowerImport } from './tower-import';
import { TowerQuestion } from './tower-question';
import { TwoNumbers } from './two-numbers';

/** What can be asked about one number, in the order an officer asks it. */
const QUESTIONS: Array<{ key: string; name: string; Answer: React.ComponentType<AskProps>; allDays?: boolean }> = [
  { key: 'contacts', name: 'In touch with', Answer: Contacts },
  { key: 'days', name: 'First and last call', Answer: Days },
  { key: 'places', name: 'Where it was', Answer: Places },
  { key: 'hours', name: 'Busy hours', Answer: Hours },
  { key: 'bursts', name: 'Bursts', Answer: Bursts },
  { key: 'conference', name: 'Conference calls', Answer: Conferences },
  { key: 'roaming', name: 'Roaming', Answer: Circles },
  { key: 'handsets', name: 'Handset and SIM', Answer: Handsets, allDays: true },
];
const LINE = 'h-9 flex-none rounded-none border-0 px-0.5 group-data-[variant=line]/tabs-list:data-active:after:bg-primary group-data-horizontal/tabs:after:bottom-[-1px]';

function ANumber({ caseId, numbers, get, choose, onOpenFile }: { caseId: string; numbers: Page<NumberRow>; get: Get; choose: Choose; onOpenFile: (id: string) => void }) {
  // The busiest number is open from the start, so that the screen answers something at once.
  const number = get('number') || [...numbers.rows].sort((a, b) => b.callCount - a.callCount)[0]!.number;
  const ask = get('ask') || 'contacts';
  const props = { caseId, number, get, choose, onOpenFile };
  const [since, until] = [get('since'), get('until')];
  const allDays = QUESTIONS.find((q) => q.key === ask)?.allDays;

  return (
    <div className="grid gap-6 lg:grid-cols-[19rem_minmax(0,1fr)]">
      <NumbersTable numbers={numbers} chosen={number} onChoose={(next) => choose({ number: next, with: null })} />
      <section aria-label={`Number ${number}`} className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <h2 className="font-mono text-lg font-semibold">{number}</h2>
          <div className="flex flex-wrap items-end gap-2 text-sm">
            <DayField label="From day" value={since} disabled={allDays} onChange={(day) => choose({ since: day })} />
            <DayField label="To day" value={until} disabled={allDays} onChange={(day) => choose({ until: day })} />
            {(since || until) && <Button variant="ghost" onClick={() => choose({ since: null, until: null })}>All days</Button>}
          </div>
        </div>
        {since && until && since > until ? <p role="alert" className="text-sm">The last day is before the first. Change one of them.</p> : (
          <Tabs value={ask} onValueChange={(next) => choose({ ask: next === 'contacts' ? null : String(next) })} className="gap-4">
            <TabsList variant="line" className="w-full flex-wrap justify-start gap-x-4 border-b p-0 group-data-horizontal/tabs:h-auto">
              {QUESTIONS.map((q) => <TabsTrigger key={q.key} value={q.key} className={LINE}>{q.name}</TabsTrigger>)}
              <TabsTrigger value="two" className={LINE}>With another number</TabsTrigger>
            </TabsList>
            {QUESTIONS.map(({ key, Answer }) => <TabsContent key={key} value={key} className="space-y-3">{key === ask && <Answer key={number} {...props} />}</TabsContent>)}
            <TabsContent value="two" className="space-y-4">{ask === 'two' && <TwoNumbers {...props} numbers={numbers.rows} />}</TabsContent>
          </Tabs>
        )}
      </section>
    </div>
  );
}

function Records({ caseId, get, choose }: { caseId: string; get: Get; choose: Choose }) {
  const numbers = useCaseNumbers(caseId);
  const [openFile, setOpenFile] = useState<string | null>(null);

  if (numbers.error) return <ErrorState title="The call records could not be loaded." message={numbers.error.message} onRetry={() => void numbers.refetch()} />;
  if (!numbers.data) return <p role="status" className="text-sm text-muted-foreground">Reading the call records...</p>;
  const none = numbers.data.rows.length === 0;
  if (none && !numbers.data.hidden) {
    return (
      <div className="rounded-xl border bg-card px-6 py-12 text-center">
        <h2 className="text-base font-semibold">This case has no call records yet</h2>
        <p className="mt-1 text-sm text-muted-foreground">Add the operator&apos;s call record under Evidence and import its rows. Then they can be asked here.</p>
        <Link href={`/cases/${caseId}`} className="mt-3 inline-block text-sm font-medium text-primary underline">Open the case</Link>
      </div>
    );
  }

  const tab = get('tab') || 'number';
  return (
    <>
      <Tabs value={tab} onValueChange={(next) => choose({ tab: next === 'number' ? null : String(next) })} className="gap-5">
        <TabsList className="max-w-full justify-start overflow-x-auto group-data-horizontal/tabs:h-9">
          <TabsTrigger value="number" className="flex-none px-3">A number</TabsTrigger>
          <TabsTrigger value="place" className="flex-none px-3">A place and time</TabsTrigger>
          <TabsTrigger value="calls" className="flex-none px-3">All calls and messages</TabsTrigger>
          <TabsTrigger value="towers" className="flex-none px-3">Tower list</TabsTrigger>
        </TabsList>
        <TabsContent value="number">{tab === 'number' && none && <LeftOut hidden={numbers.data.hidden} />}{tab === 'number' && !none && <ANumber caseId={caseId} numbers={numbers.data} get={get} choose={choose} onOpenFile={setOpenFile} />}</TabsContent>
        <TabsContent value="place">{tab === 'place' && <TowerQuestion caseId={caseId} choose={choose} />}</TabsContent>
        <TabsContent value="calls">{tab === 'calls' && <CallList caseId={caseId} get={get} choose={choose} onOpenFile={setOpenFile} />}</TabsContent>
        <TabsContent value="towers">{tab === 'towers' && <TowerImport caseId={caseId} />}</TabsContent>
      </Tabs>
      <SourceSheet evidenceId={openFile} onClose={() => setOpenFile(null)} />
    </>
  );
}

/** Everything that belongs to one case leaves the address when another is chosen. */
const LEFT_BEHIND = ['number', 'with', 'tab', 'ask', 'since', 'until', 'of', 'other', 'way', 'kind', 'from', 'to', 'night', 'cell', 'circle', 'sort', 'page'];

export function CdrWorkspace() {
  const t = useTranslations('CDR');
  const { get, choose } = useAddress();
  const caseId = get('caseId');

  return (
    <PageFrame title={t('title')} description="Start from one number, or from one place and time. Every line names its file and row." icon={PhoneCall}>
      <CaseBar>
        <CasePicker value={caseId} onChange={(next) => choose({ ...Object.fromEntries(LEFT_BEHIND.map((key) => [key, null])), caseId: next })} />
      </CaseBar>
      {caseId ? (
        <Records key={caseId} caseId={caseId} get={get} choose={choose} />
      ) : (
        <PickCaseHint icon={Smartphone} title="Read a case's phone records" steps={['Choose a case', 'Pick a number, or a place and time', 'Open the file behind each line']} />
      )}
    </PageFrame>
  );
}
