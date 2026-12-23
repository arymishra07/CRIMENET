'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useSession } from '@/features/auth/lib/auth-client';
import { AppError } from '@/lib/api/error';
import { usePermissions } from '@/lib/hooks/use-can';
import { useEvidenceDetail } from '@/features/evidence/api/file';
import { type OffenceOption, useStationOptions } from '../../api/case-lookups';
import { type NewCase, type ReadBackField, useCreateCase } from '../../hooks/use-cases';
import { currentISTYear, istToIso } from '../../lib/new-case';
import { placeFrom } from '../../lib/place';
import { ErrorState, LoadingState, Note } from '../states';
import { type CaseDraft, type Confirmed, DraftNotice, ReadBack, draftValues, isReadBack } from './fir-draft';
import { FormFromGivenFir, GiveFirFirst, type GivenFir } from './fir-first';
import { OffencePicker } from './offence-picker';

const selectClass = 'h-9 w-full rounded-lg border border-input bg-transparent px-2.5 text-sm disabled:opacity-60';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1 text-sm font-medium">
      <span>{label}</span>
      {children}
    </label>
  );
}

/** `fromFile` is a police report on file whose fields fill the form in. */
export function NewCaseForm({ fromFile }: { fromFile?: string }) {
  const [firId, setFirId] = useState<string | null>(null);
  const [byHand, setByHand] = useState(false);
  if (fromFile) return <FormFromReport fileId={fromFile} />;
  const pickFir = (id: string | null) => {
    setFirId(id);
    setByHand(false);
  };
  if (!firId) return <CaseForm above={<GiveFirFirst onGiven={pickFir} />} />;
  return (
    <FormFromGivenFir
      id={firId}
      byHand={byHand}
      onByHand={() => setByHand(true)}
      onOther={() => pickFir(null)}
      form={(given, draft) => <CaseForm key={draft ? 'read' : 'by-hand'} given={given} draft={draft} />}
    />
  );
}

function FormFromReport({ fileId }: { fileId: string }) {
  const file = useEvidenceDetail(fileId);
  if (file.isPending) return <LoadingState label="Reading the report..." />;
  if (file.error) return <ErrorState title="The report could not be opened" onRetry={() => void file.refetch()} />;
  const fir = file.data.textCheck?.fir;
  if (!fir) return <Note>Nothing could be read from this file for a new case. <Link href="/cases/new" className="underline">Fill in the form yourself</Link>.</Note>;
  return <CaseForm draft={{ fileId, fileName: file.data.evidence.originalFileName, fir }} />;
}

/** `given` is an FIR on record that becomes the FIR of the case. `above` is shown to those who may register one. */
function CaseForm({ draft, given, above }: { draft?: CaseDraft; given?: GivenFir; above?: React.ReactNode }) {
  const router = useRouter();
  const session = useSession();
  const permissions = usePermissions();
  const stations = useStationOptions();
  const createCase = useCreateCase();

  const [read] = useState(() => (draft ? draftValues(draft) : null));
  const [confirmed, setConfirmed] = useState<Confirmed>({});
  const [firNumber, setFirNumber] = useState(read?.firNumber ?? '');
  const [firYear, setFirYear] = useState(() => read?.firYear ?? currentISTYear());
  const [stationId, setStationId] = useState('');
  const [offenseType, setOffenseType] = useState('');
  const [sections, setSections] = useState<OffenceOption[]>([]);
  const [classification, setClassification] = useState<NewCase['classification']>('ROUTINE');
  const [occurredAt, setOccurredAt] = useState(read?.occurredAt ?? '');
  const [registeredAt, setRegisteredAt] = useState(read?.registeredAt ?? '');
  const [narrative, setNarrative] = useState(read?.narrative ?? '');
  const [place, setPlace] = useState('');
  const [problem, setProblem] = useState<string | null>(null);

  if (session.isPending || permissions.isPending) return <LoadingState label="Checking your access..." />;
  if (permissions.isError) {
    return <ErrorState title="Your access could not be checked" onRetry={() => void permissions.refetch()} />;
  }
  const mayCreate =
    Array.isArray(permissions.data) &&
    permissions.data.some((p: { resource: string; action: string }) => p.resource === 'case' && p.action === 'create');
  if (!mayCreate) return <Note>Your role cannot register cases.</Note>;

  const user = session.data?.user as { role?: string; policeStationId?: string | null } | undefined;
  const ownStation = user?.policeStationId ?? '';
  // The server applies the same rule; this only keeps the form from offering a refused choice.
  const bound = user?.role !== 'SUPERVISOR' || ownStation !== '';
  if (bound && !ownStation) {
    return <Note>Your account has no police station, so a case cannot be registered. Ask an administrator.</Note>;
  }
  const chosenStation = bound ? ownStation : stationId;
  const ownStationName = stations.data?.find((s) => s.id === ownStation)?.name;
  const values: Record<ReadBackField, string> = {
    firNumber,
    firYear,
    policeStationId: stations.data?.find((s) => s.id === chosenStation)?.name ?? chosenStation,
    occurredAt: occurredAt.replace('T', ' '),
    registeredAt: registeredAt.replace('T', ' '),
    offenceSectionIds: sections.map((s) => `${s.act} ${s.code}`).join(', ') || 'none chosen',
    narrative,
  };

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    createCase.reset();
    const occurred = istToIso(occurredAt);
    const registered = istToIso(registeredAt);
    const year = Number(firYear);
    const at = placeFrom(place);
    let issue: string | null = null;
    if (!firNumber.trim() || !offenseType.trim() || !narrative.trim() || !chosenStation) {
      issue = 'Fill in the FIR number, police station, offence type and narrative.';
    } else if (!Number.isInteger(year) || year < 1900 || year > 2100) {
      issue = 'Enter a four-digit FIR year.';
    } else if (!occurred || !registered) {
      issue = 'Enter when the offence occurred and when the FIR was registered.';
    } else if (occurred > registered) {
      issue = 'The offence cannot occur after the FIR was registered.';
    } else if (typeof at === 'string') {
      issue = at;
    } else if (draft && !isReadBack(values, confirmed)) {
      issue = 'Read each value back against the report and tick it.';
    }
    setProblem(issue);
    if (issue || !occurred || !registered || typeof at === 'string') return;

    createCase.mutate(
      {
        firNumber: firNumber.trim(),
        firYear: year,
        policeStationId: chosenStation,
        offenseType: offenseType.trim(),
        narrative: narrative.trim(),
        occurredAt: occurred,
        registeredAt: registered,
        classification,
        offenceSectionIds: sections.map((s) => s.id),
        ...at,
        ...(given && { fir: given }),
        ...(draft && { readBack: { evidenceFileId: draft.fileId, confirmed: Object.keys(values) as ReadBackField[] } }),
      },
      { onSuccess: (created) => router.push(`/cases/${created.id}`) },
    );
  };

  const failure =
    createCase.error instanceof AppError && createCase.error.status === 409 && !createCase.error.message.startsWith('This FIR')
      ? 'A case with this FIR number and year already exists at this police station.'
      : createCase.error?.message;

  const form = (
    <form onSubmit={submit} noValidate className="space-y-4">
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="FIR number">
          <Input value={firNumber} onChange={(e) => setFirNumber(e.target.value)} />
        </Field>
        <Field label="FIR year">
          <Input type="number" value={firYear} onChange={(e) => setFirYear(e.target.value)} />
        </Field>
        <Field label="Police station">
          {bound ? (
            <Input value={ownStationName ?? `Your station (${ownStation})`} readOnly />
          ) : (
            <select className={selectClass} value={stationId} disabled={!stations.data} onChange={(e) => setStationId(e.target.value)}>
              <option value="">{stations.isPending ? 'Loading stations...' : 'Choose a station'}</option>
              {stations.data?.map((s) => (
                <option key={s.id} value={s.id}>{s.district ? `${s.name}, ${s.district}` : s.name}</option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Classification">
          <select className={selectClass} value={classification} onChange={(e) => setClassification(e.target.value as NewCase['classification'])}>
            <option value="ROUTINE">Routine</option>
            <option value="SENSITIVE">Sensitive</option>
            <option value="RESTRICTED">Restricted</option>
          </select>
        </Field>
        <Field label="Occurred at (IST)">
          <Input type="datetime-local" value={occurredAt} onChange={(e) => setOccurredAt(e.target.value)} />
        </Field>
        <Field label="Registered at (IST)">
          <Input type="datetime-local" value={registeredAt} onChange={(e) => setRegisteredAt(e.target.value)} />
        </Field>
      </div>
      {!bound && stations.isError && (
        <p role="alert" className="text-sm text-destructive">
          {stations.error.message}{' '}
          <button type="button" className="underline" onClick={() => void stations.refetch()}>Try again</button>
        </p>
      )}
      {!bound && stations.data?.length === 0 && <Note>No police station is set up yet. An administrator has to add one.</Note>}
      <div className="space-y-1">
        <Field label="Place, latitude and longitude (if known)">
          <Input value={place} onChange={(e) => setPlace(e.target.value)} placeholder="28.70410, 77.10250" />
        </Field>
        <Note>Any map gives these two numbers for a spot. Without them the case is not shown on the map.</Note>
      </div>
      <Field label="Offence type">
        <Input value={offenseType} onChange={(e) => setOffenseType(e.target.value)} />
      </Field>
      <OffencePicker selected={sections} onChange={setSections} />
      <Field label="Narrative">
        <Textarea rows={6} value={narrative} onChange={(e) => setNarrative(e.target.value)} />
      </Field>

      {draft && <ReadBack draft={draft} values={values} confirmed={confirmed} onChange={setConfirmed} />}
      {(problem || failure) && (
        <p role="alert" className="text-sm text-destructive">{problem ?? failure}</p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={createCase.isPending || createCase.isSuccess}>
          {createCase.isPending ? 'Saving...' : 'Register case'}
        </Button>
        <Link href="/cases" className="inline-flex items-center px-3 text-sm underline">Cancel</Link>
      </div>
    </form>
  );
  // Outside the form: its page view has buttons of its own.
  return draft || above ? <div className="space-y-4">{above}{draft && <DraftNotice draft={draft} />}{form}</div> : form;
}
