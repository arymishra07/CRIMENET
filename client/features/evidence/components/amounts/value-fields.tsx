'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import type { AmountCheck, AmountPlace } from '../../api/amount-checks';
import type { Correction, NewCorrection } from '../../api/second-officer';
import type { Show } from './names';

type FieldName = NewCorrection['field'];
/** The names of the values, and how each is stored among what was read. A sum is named after its paper. */
export const FIELDS: Record<FieldName, { name: string; kind: string | null }> = {
  total: { name: 'Sum', kind: null }, invoiceId: { name: 'Invoice number', kind: 'invoice_number' }, revision: { name: 'Revision', kind: 'invoice_revision' },
  issuer: { name: 'Issuer', kind: 'issuer' }, issuerTaxId: { name: 'Tax number of the issuer', kind: 'issuer_tax_number' }, invoiceDate: { name: 'Invoice date', kind: 'invoice_date' },
  currency: { name: 'Currency', kind: 'currency' }, taxScope: { name: 'Whether tax is included', kind: 'tax_scope' }, rounding: { name: 'Rounding rule', kind: 'rounding_rule' },
};

export function Field({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId();
  return <div className="space-y-1"><label htmlFor={id} className="block font-medium">{label}</label>{children(id)}</div>;
}

/** The papers of a result whose values were read by their labels. A statement in a CSV file is not among them. */
export const readClaims = (check: AmountCheck) => check.sources.flatMap(({ claim }) => (claim?.run.method === 'labelled-values' && claim.observations[0] ? [claim] : []));

export type ChosenValue = Pick<NewCorrection, 'field' | 'value' | 'place' | 'expected'> & { claimId: string };

/** Which value of which paper, what it says, and on which page. `ready` is null until all of it is given. */
export function useValueFields({ check, corrections, nameOf, onOpen }: Pick<Show, 'nameOf' | 'onOpen'> & { check: AmountCheck; corrections: Correction[] }) {
  const claims = readClaims(check);
  const [claimId, setClaimId] = useState(claims[0]?.id ?? '');
  const [field, setField] = useState<FieldName>('total');
  const [value, setValue] = useState('');
  const [typedPage, setPage] = useState<string | null>(null);

  const claim = claims.find(({ id }) => id === claimId);
  const fileId = claim?.observations[0]!.evidenceFileId;
  const kind = FIELDS[field].kind ?? claim?.kind;
  const seen = claim?.observations.find((one) => one.kind === kind);
  const at = seen?.locator as (AmountPlace & { rect?: [number, number, number, number] | null }) | null | undefined;
  const readOn = at?.kind === 'page' ? at.page : null;
  const page = typedPage ?? String(readOn ?? 1);
  const before = corrections.find((one) => one.evidenceFileId === fileId && one.field === field);
  const isPage = /^[1-9]\d{0,4}$/.test(page);

  const ready: ChosenValue | null = claim && value.trim() && isPage ? {
    claimId, field, value: value.trim(), expected: before?.id ?? null,
    // The exact place the reader used, while the page is still that one.
    place: { page: Number(page), rect: Number(page) === readOn ? at?.rect ?? null : null },
  } : null;
  const pick = <T extends string>(set: (next: T) => void) => (event: React.ChangeEvent<HTMLSelectElement>) => { set(event.target.value as T); setPage(null); };

  const fields = (
    <div className="grid gap-3 md:grid-cols-2">
      <Field label="Paper">
        {(id) => (
          <NativeSelect id={id} className="w-full" value={claimId} onChange={pick(setClaimId)}>
            {claims.map((one) => <NativeSelectOption key={one.id} value={one.id}>{nameOf(one.observations[0]!.evidenceFileId)}</NativeSelectOption>)}
          </NativeSelect>
        )}
      </Field>
      <Field label="Value">
        {(id) => (
          <NativeSelect id={id} className="w-full" value={field} onChange={pick<FieldName>(setField)}>
            {Object.entries(FIELDS).map(([key, { name }]) => <NativeSelectOption key={key} value={key}>{name}</NativeSelectOption>)}
          </NativeSelect>
        )}
      </Field>
      <Field label="What the page says">
        {(id) => <Input id={id} value={value} maxLength={300} onChange={(event) => setValue(event.target.value)} />}
      </Field>
      <Field label="On page">
        {(id) => (
          <div className="flex gap-2">
            <Input id={id} inputMode="numeric" value={page} onChange={(event) => setPage(event.target.value)} />
            <Button type="button" variant="outline" disabled={!fileId || !isPage} onClick={() => onOpen({ id: fileId!, page: Number(page) })}>Open page</Button>
          </div>
        )}
      </Field>
      <p className="md:col-span-2">
        Read as: <span className="font-mono">{seen?.rawValue ?? 'nothing certain'}</span>
        {before && <>. Corrected by {before.by.name} to <span className="font-mono">{before.typed}</span>. A new correction takes the place of that one.</>}
      </p>
    </div>
  );
  return { fields, ready };
}
