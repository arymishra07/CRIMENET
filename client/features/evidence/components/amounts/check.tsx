'use client';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Note } from '@/features/cases/components/states';
import type { AmountCheck, AmountClaim, AmountPlace } from '../../api/amount-checks';
import type { Correction } from '../../api/second-officer';
import { SourceCount } from '../links/source-count';
import { Contests } from './contests';
import { Corrections } from './corrections';
import { Decision } from './decision';
import { Disagree } from './disagree';
import { OUTCOME, placeOf, titleOf, type Place, type Show } from './names';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const STATES: Record<string, string> = {
  AUTHENTICATED: 'it comes from the supplier', NOT_CONFIRMED: 'this was checked and not confirmed', UNAVAILABLE: 'this could not be checked',
};
const SOURCES: Record<string, string> = {
  invoice_total: 'Invoice', supplier_confirmed_total: 'Reply of the supplier', amount_paid: 'Payment', document_total: 'Other file',
  closing_balance: 'Closing balance', opening_balance_and_entries: 'Opening balance and entries',
};
const ROUNDING = { EXACT: 'Compared exactly, without rounding.', WHOLE_RUPEE: 'Both sums rounded to a whole rupee.' };

/** The value the claim states, or whatever was read for it. */
const valueOf = ({ kind, observations }: AmountClaim) =>
  observations.find((seen) => seen.kind === kind) ?? observations.find((seen) => seen.kind === 'statement_entries') ?? observations[0];

function Source({ claim, nameOf, onOpen }: { claim: AmountClaim; nameOf: (id: string) => string; onOpen: (place: Place) => void }) {
  const value = valueOf(claim);
  if (!value) return null;
  const { evidenceFileId } = value;
  const locator = value.locator as AmountPlace | null;
  const found = value.kind === claim.kind || value.kind === 'statement_entries';
  const name = nameOf(evidenceFileId);
  const page = locator?.kind === 'page' && found ? locator.page : null;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <span>
        {SOURCES[claim.kind] ?? 'File'}: {found && value.rawValue ? <span className="font-mono">{value.rawValue}</span> : 'no sum found'}
      </span>
      <Button size="sm" variant="outline" onClick={() => onOpen({ id: evidenceFileId, page })}>
        {page ? `Open page ${page} of ${name}` : locator?.kind === 'row' ? `Open ${name}, row ${locator.row}` : `Open ${name}`}
      </Button>
    </li>
  );
}

function Conflicts({ check, nameOf }: { check: AmountCheck; nameOf: (id: string) => string }) {
  if (check.conflicts.length === 0) return null;
  return (
    <ul className="space-y-1 border-l-2 border-attention pl-3" aria-label="Values that do not agree">
      {check.conflicts.map(({ what, values }) => (
        <li key={what}>
          Does not agree: {what}: {values.map(({ evidenceFileId, text, locator }) => `${text} (${nameOf(evidenceFileId)}${placeOf(locator as AmountPlace | null)})`).join(' / ')}
        </li>
      ))}
    </ul>
  );
}

/** One result. `standing` is the correction of each value that counts now, for the form that corrects it again. */
export function Check({ check, corrections, ...show }: Show & { check: AmountCheck; corrections: Correction[] }) {
  const { caseId, nameOf, onOpen } = show;
  const { detail, run } = check;
  const { arithmetic, authority, repeated = [], balanceJumps = [] } = detail;
  const claims = check.sources.flatMap(({ role, claim }) => (claim ? [{ role, claim }] : []));
  const how = claims.find(({ claim }) => claim.kind === 'source_authority')?.claim.observations[0]?.rawValue;
  const papers = claims.filter(({ claim }) => claim.kind !== 'source_authority').sort((a, b) => Number(b.role === 'SUBJECT') - Number(a.role === 'SUBJECT'));
  const outcome = OUTCOME[check.outcome];

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={outcome.badge}>{outcome.name}</Badge>
        <span className="font-medium">{titleOf(check)}</span>
      </div>
      <Corrections check={check} {...show} />
      {check.sourcesReplaced && <p role="status">Something this result rests on has changed since. It has to be compared again.</p>}
      <Conflicts check={check} nameOf={nameOf} />
      {detail.reasons.length > 0 && (
        <ul className="list-disc space-y-1 pl-5" aria-label="What is missing or differs">
          {detail.reasons.map(({ code, text, evidenceFileId }) => (
            <li key={`${code}:${text}:${evidenceFileId}`}>{evidenceFileId ? `${nameOf(evidenceFileId)}: ` : ''}{text}</li>
          ))}
        </ul>
      )}
      {arithmetic && (
        <div className="space-y-1 rounded-md border p-3">
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
            {arithmetic.amounts.map(({ label, text, rounded }) => (
              <div key={label} className="contents">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-mono">{text}{rounded && `, rounded ${rounded}`}</dd>
              </div>
            ))}
          </dl>
          <p className="font-mono">{arithmetic.operation}</p>
          {arithmetic.stated && <p>{arithmetic.stated.label}: {arithmetic.stated.text}. Difference: {arithmetic.difference.text}.</p>}
          {detail.rounding && <Note>{ROUNDING[detail.rounding]}</Note>}
        </div>
      )}
      <ul className="space-y-2" aria-label="Sources">
        {papers.map(({ claim }) => <Source key={claim.id} claim={claim} nameOf={nameOf} onOpen={onOpen} />)}
      </ul>
      {check.firPart && <p className="border-l-2 border-attention pl-3">{check.firPart.note}</p>}
      <SourceCount count={check.sourceCount} />
      {authority && (
        <p>
          Origin of the reply: {STATES[authority.state] ?? authority.state}. Recorded by {authority.recordedBy}, {when.format(new Date(authority.recordedAt))}
          {how && `: "${how}"`}{authority.method.startsWith('test-double') && ' (a stand-in for tests, not a real check)'}
        </p>
      )}
      {repeated.length > 0 && (
        <p>
          Printed twice, counted once: {repeated.slice(0, 5).map(({ evidenceFileId, row, sameAs }) => `Row ${row} of ${nameOf(evidenceFileId)} is row ${sameAs.row} of ${nameOf(sameAs.evidenceFileId)}`).join('; ')}
          {repeated.length > 5 && `; and ${repeated.length - 5} more`}.
        </p>
      )}
      {balanceJumps.length > 0 && (
        <p>The running balance does not follow at {balanceJumps.slice(0, 5).map(({ evidenceFileId, row }) => `row ${row} of ${nameOf(evidenceFileId)}`).join(', ')}{balanceJumps.length > 5 && ' and more'}.</p>
      )}
      <p>Next step: {check.nextStep}</p>
      <Contests check={check} {...show} />
      <Decision check={check} caseId={caseId} onOpen={onOpen} />
      <Disagree check={check} corrections={corrections} {...show} />
      <Note>Rule {detail.rule.id}, version {detail.rule.version}. Compared {when.format(new Date(run.finishedAt))}.</Note>
    </div>
  );
}
