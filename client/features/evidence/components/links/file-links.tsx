'use client';

import { useId, useRef, useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { Note, Panel } from '@/features/cases/components/states';
import { useCan } from '@/lib/hooks/use-can';
import { useDecideLink, useSourceLinks, type Decision, type SourceLink } from '../../api/source-links';
import { FileSheet } from '../detail/file-sheet';
import type { EvidenceItem } from '../vault/vault-grid';
import { AddLink } from './add-link';
import { KINDS } from './kinds';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const STATES = {
  CANDIDATE: { name: 'Needs a decision', badge: 'secondary' },
  ACCEPTED: { name: 'Accepted', badge: 'default' },
  DISMISSED: { name: 'Dismissed', badge: 'outline' },
} as const;
const DECISIONS = { ACCEPTED: 'Accepted', DISMISSED: 'Dismissed', NEEDS_MORE: 'More asked for' };

type OpenFile = SourceLink['from'];
const KIND_NAMES: Record<string, string> = { FIR: 'FIR', FIR_SUSPECTED: 'Looks like an FIR' };

/** Why this link is here, in words. A likeness is no measure of anything, so none is given. */
function Proposal({ link: { from, to, proposed } }: { link: SourceLink }) {
  const { by, at, reason, likeness } = proposed;
  if (by) return <p>Added by {by.name}, {when.format(new Date(at))}{reason && `: "${reason}"`}</p>;
  if (!likeness) return <p>Proposed by the server, {when.format(new Date(at))}.</p>;
  const only = [[from.fileName, likeness.onlyInFrom], [to.fileName, likeness.onlyInTo]] as const;
  return (
    <div>
      <p>
        {likeness.how === 'PICTURE' ? 'The two pictures look almost the same.' : likeness.same ? 'The text of both files is the same.' : 'Most of the text and of the numbers in both files is the same.'}
      </p>
      {only.map(([name, values]) => values.length > 0 && <p key={name}>Numbers only in {name}: <span className="font-mono">{values.join('; ')}</span></p>)}
    </div>
  );
}

function DecisionForm({ caseId, link, decision, onClose }: { caseId: string; link: SourceLink; decision: Decision; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const decide = useDecideLink(caseId);
  const field = useId();
  const given = reason.trim();
  return (
    <form
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        decide.mutate({ link, decision, reason: given }, { onSuccess: onClose });
      }}
    >
      <label htmlFor={field} className="font-medium">Reason for {decision === 'ACCEPTED' ? 'accepting' : 'dismissing'} this link</label>
      <Textarea id={field} autoFocus value={reason} maxLength={2000} onChange={(event) => setReason(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!given || decide.isPending}>{decision === 'ACCEPTED' ? 'Accept this link' : 'Dismiss this link'}</Button>
        <Button type="button" size="sm" variant="outline" onClick={onClose}>Cancel</Button>
      </div>
      {decide.error && <p role="alert" className="text-destructive">{decide.error.message}</p>}
    </form>
  );
}

function Link({ caseId, link, mayDecide, onOpen }: { caseId: string; link: SourceLink; mayDecide: boolean; onOpen: (file: OpenFile) => void }) {
  const [deciding, setDeciding] = useState<Decision | null>(null);
  const item = useRef<HTMLLIElement>(null);
  const { from, to, kind, state, reviews } = link;
  const title = `${from.fileName} ${KINDS[kind]} ${to.fileName}`;
  const fir = (file: OpenFile) => (KIND_NAMES[file.kind] ? ` (${KIND_NAMES[file.kind]})` : '');
  const close = () => {
    setDeciding(null);
    item.current?.focus();
  };
  return (
    <li ref={item} tabIndex={-1} aria-label={title} className="space-y-2 py-4 text-sm outline-none first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={STATES[state].badge}>{STATES[state].name}</Badge>
        <span className="break-all">
          <span className="font-medium">{from.fileName}</span>{fir(from)} {KINDS[kind]} <span className="font-medium">{to.fileName}</span>{fir(to)}
        </span>
      </div>
      <Proposal link={link} />
      {reviews.length > 0 && (
        <ol aria-label="Decisions" className="space-y-1">
          {reviews.map(({ sequence, decision, reviewer, createdAt, reason }) => (
            <li key={sequence}>{DECISIONS[decision]} by {reviewer.name}, {when.format(new Date(createdAt))}: &quot;{reason}&quot;</li>
          ))}
        </ol>
      )}
      <div className="flex flex-wrap gap-2">
        {[from, to].map((file) => <Button key={file.id} size="sm" variant="outline" onClick={() => onOpen(file)}>Open {file.fileName}</Button>)}
        {mayDecide && !deciding && (
          <>
            {state !== 'ACCEPTED' && <Button size="sm" aria-label={`Accept: ${title}`} onClick={() => setDeciding('ACCEPTED')}>Accept</Button>}
            {state !== 'DISMISSED' && <Button size="sm" variant="secondary" aria-label={`Dismiss: ${title}`} onClick={() => setDeciding('DISMISSED')}>Dismiss</Button>}
          </>
        )}
      </div>
      {deciding && <DecisionForm caseId={caseId} link={link} decision={deciding} onClose={close} />}
    </li>
  );
}

/** Which files of the case belong together, why somebody thinks so, and what was decided. */
export function FileLinks({ caseId, files }: { caseId: string; files: EvidenceItem[] }) {
  const query = useSourceLinks(caseId);
  const mayDecide = useCan('case', 'update', caseId);
  const [only, setOnly] = useState('');
  const [open, setOpen] = useState<OpenFile | null>(null);
  const { links = [], notCompared = [], graph } = query.data ?? {};
  const linked = new Map(links.flatMap(({ from, to }) => [from, to]).map((file) => [file.id, file.fileName]));
  const shown = links
    .filter(({ from, to }) => !linked.has(only) || from.id === only || to.id === only)
    .sort((a, b) => Number(b.state === 'CANDIDATE') - Number(a.state === 'CANDIDATE'));

  return (
    <Panel
      title="Links between files"
      meta={linked.size > 2 && (
        <NativeSelect size="sm" aria-label="Show links of" value={only} onChange={(event) => setOnly(event.target.value)}>
          <NativeSelectOption value="">All files</NativeSelectOption>
          {[...linked].map(([id, name]) => <NativeSelectOption key={id} value={id}>{name}</NativeSelectOption>)}
        </NativeSelect>
      )}
    >
      {query.isPending ? <p role="status" className="text-xs text-muted-foreground">Loading...</p> : query.isError ? (
        <p role="status" className="text-sm">
          The links between files could not be loaded.
          <Button size="sm" variant="outline" className="ml-3" onClick={() => void query.refetch()}>Try again</Button>
        </p>
      ) : (
        <>
          <Note>
            A copy or part that is accepted counts with its original as one source. A link says nothing about whether a file is genuine.
          </Note>
          {graph === 'NOT_UP_TO_DATE' && (
            <p role="status" className="text-sm">
              The graph database is not up to date with these links. This list is complete.
              <Button size="sm" variant="outline" className="ml-3" disabled={query.isFetching} onClick={() => void query.refetch()}>Check again</Button>
            </p>
          )}
          {links.length === 0 && <Note>No links between files are recorded or proposed in this case.</Note>}
          <ul className="divide-y">
            {shown.map((link) => <Link key={link.id} caseId={caseId} link={link} mayDecide={mayDecide} onOpen={setOpen} />)}
          </ul>
          {notCompared.length > 0 && (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer">Not searched for copies: {notCompared.length} of the files</summary>
              <p className="mt-1">These are tables, files with little text, files that are not read yet or not completely, and files read before this search was added. Reading a file again searches it.</p>
              <ul className="mt-1 list-disc pl-5">{notCompared.map(({ id, fileName }) => <li key={id}>{fileName}</li>)}</ul>
            </details>
          )}
          {mayDecide && files.length > 1 && <AddLink caseId={caseId} files={files} />}
        </>
      )}
      <FileSheet file={open && { id: open.id, title: open.fileName, uploadedAt: open.uploadedAt }} onClose={() => setOpen(null)} />
    </Panel>
  );
}
