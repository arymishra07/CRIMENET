'use client';

import { FIELD_NAMES, readingNote, type DraftField, type FirDraft, type FirFieldName } from '@/features/evidence/api/text-check';
import { PageView } from '@/features/evidence/components/detail/page-view';
import { NotFound } from '@/features/evidence/components/detail/text-check';
import type { ReadBackField } from '../../hooks/use-cases';

/** A police report on file that a new case is filled in from. */
export interface CaseDraft {
  fileId: string;
  fileName: string;
  fir: FirDraft;
  /** It was given on this screen and belongs to no case yet. */
  waiting?: boolean;
}

const fieldOf = (draft: CaseDraft, name: FirFieldName) => draft.fir.fields.find((field) => field.name === name);

/** The first values of the form. What is in dispute, uncertain or missing stays empty. */
export function draftValues(draft: CaseDraft) {
  return {
    firNumber: fieldOf(draft, 'firNumber')?.value ?? '',
    firYear: fieldOf(draft, 'year')?.value ?? '',
    occurredAt: fieldOf(draft, 'occurredFrom')?.localTime ?? '',
    registeredAt: fieldOf(draft, 'registeredAt')?.localTime ?? '',
    narrative: draft.fir.narrative ?? '',
  };
}

function Report({ field, name }: { field?: DraftField; name: FirFieldName }) {
  if (!field) return <span className="block text-xs text-muted-foreground">{FIELD_NAMES[name]}: not found in the report.</span>;
  return (
    <span className="block text-xs text-muted-foreground">
      {FIELD_NAMES[name]}{field.value ? `: ${field.value}` : ''}, page {field.page}. {readingNote(field)}
    </span>
  );
}

export function DraftNotice({ draft }: { draft: CaseDraft }) {
  return (
    <div className="space-y-3 rounded-md border border-attention p-3 text-sm">
      <p>
        Filled in from <span className="break-all font-medium">{draft.fileName}</span>. The values were read by software. The station, the offence
        type and the sections are left for you to choose.
      </p>
      <NotFound fir={draft.fir} />
      <PageView fileId={draft.fileId} title={draft.fileName} paged waiting={draft.waiting} />
    </div>
  );
}

const READ_BACK: { name: ReadBackField; label: string; from: FirFieldName[] }[] = [
  { name: 'firNumber', label: 'FIR number', from: ['firNumber'] },
  { name: 'firYear', label: 'FIR year', from: ['year'] },
  { name: 'policeStationId', label: 'Police station', from: ['policeStation', 'district'] },
  { name: 'occurredAt', label: 'Occurred at', from: ['occurredFrom', 'occurredTo'] },
  { name: 'registeredAt', label: 'Registered at', from: ['registeredAt', 'receivedAt'] },
  { name: 'offenceSectionIds', label: 'Sections', from: ['actsAndSections'] },
  { name: 'narrative', label: 'Narrative', from: [] },
];

/** What was ticked, with the value it was ticked for: changing the value takes the tick away. */
export type Confirmed = Partial<Record<ReadBackField, string>>;

export const isReadBack = (values: Record<ReadBackField, string>, confirmed: Confirmed) =>
  READ_BACK.every(({ name }) => confirmed[name] === values[name]);

export function ReadBack({ draft, values, confirmed, onChange }: {
  draft: CaseDraft;
  values: Record<ReadBackField, string>;
  confirmed: Confirmed;
  onChange: (confirmed: Confirmed) => void;
}) {
  return (
    <fieldset className="space-y-2 rounded-md border p-3 text-sm">
      <legend className="px-1 font-medium">Read each value back against the page, then tick it</legend>
      {READ_BACK.map(({ name, label, from }) => (
        <div key={name}>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={confirmed[name] === values[name]}
              onChange={(e) => onChange({ ...confirmed, [name]: e.target.checked ? values[name] : undefined })}
            />
            <span>
              {label}: {name === 'narrative' ? 'as written above' : <strong className="font-medium">{values[name] || 'empty'}</strong>}
            </span>
          </label>
          <div className="pl-6">{from.map((field) => <Report key={field} name={field} field={fieldOf(draft, field)} />)}</div>
        </div>
      ))}
    </fieldset>
  );
}
