'use client';

import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Skeleton } from '@/components/ui/skeleton';
import { formatIST } from '@/features/cases/lib/format';
import { useRecordApproval, useSecondReaderStatus, useWithdrawApproval, type Approval, type SecondReaderStatus } from '../api/second-reader';

const PARTS = { 'fir-fields': 'Unclear fields of a scanned police report', 'bill-fields': 'Bills and letters with an unknown layout' } as const;
const REGIONS = { us: 'United States only', global: 'Any country the provider uses' } as const;

export function SecondReaderSettings() {
  const status = useSecondReaderStatus();
  if (status.isPending) return <Skeleton aria-label="Loading" className="h-48 w-full" />;
  if (status.isError) return <p role="alert" className="text-sm text-destructive">{status.error.message}</p>;
  const { provider } = status.data;
  return (
    <div className="space-y-8">
      <Settings status={status.data} />
      <ApprovalOnRecord status={status.data} />
      <section aria-labelledby="second-reader-facts" className="max-w-prose space-y-2 text-sm">
        <h2 id="second-reader-facts" className="text-lg font-semibold">What to know before you approve it</h2>
        <ul className="list-disc space-y-1 pl-5">
          <li>What is asked goes to {provider}, a company in the United States. The work can be kept in the United States or be done anywhere. It cannot be kept in India.</li>
          <li>As a rule {provider} keeps what it is sent for 30 days. An agreement between your agency and the company can say otherwise.</li>
          <li>Names, numbers and addresses are taken out of a page of text first. A name that is not recognised is sent.</li>
          <li>Nothing can be hidden in a picture. Pictures have a setting of their own.</li>
          <li>Only cases marked routine are ever sent, and none with a person whose name the law protects.</li>
        </ul>
      </section>
    </div>
  );
}

function Settings({ status: { provider, model, keySet, sendsPictures, highestClass, parts, month } }: { status: SecondReaderStatus }) {
  const rows: Array<[string, React.ReactNode]> = [
    ['Provider and model', `${provider}, ${model}`],
    ['Key', keySet ? 'Set' : 'Not set'],
    ['Pictures', sendsPictures ? 'May be sent' : 'Are not sent'],
    ['Case data may leave', highestClass === 'NONE' ? 'No' : 'Routine cases only'],
    ['Spent this month', `${month.spent} US dollars${month.limit === null ? ', no limit set' : ` of ${month.limit}`}`],
    ['Asked this month', `${month.calls} times, ${month.errors} without an answer`],
    ['Quotes thrown away this month', `${month.dropped}, because they do not stand in the file`],
  ];
  return (
    <section aria-labelledby="second-reader-settings" className="space-y-3 text-sm">
      <h2 id="second-reader-settings" className="text-lg font-semibold">Settings and spending</h2>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1">
        {rows.map(([name, value]) => (
          <div key={name} className="contents"><dt className="text-muted-foreground">{name}</dt><dd>{value}</dd></div>
        ))}
        {parts.map(({ part, refusal }) => (
          <div key={part} className="contents"><dt className="max-w-56 text-muted-foreground">{PARTS[part]}</dt><dd>{refusal ?? 'Switched on'}</dd></div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">Settings are changed in the settings file of the server. The month is a calendar month in India.</p>
    </section>
  );
}

function ApprovalOnRecord({ status: { provider, approval } }: { status: SecondReaderStatus }) {
  const withdraw = useWithdrawApproval();
  return (
    <section aria-labelledby="second-reader-approval" className="space-y-3 text-sm">
      <h2 id="second-reader-approval" className="text-lg font-semibold">Written approval of the agency</h2>
      {approval ? (
        <>
          <dl className="grid grid-cols-[max-content_1fr] gap-x-6 gap-y-1">
            <dt className="text-muted-foreground">Approved by</dt><dd>{approval.approvedBy}, on {approval.approvedOn}</dd>
            <dt className="text-muted-foreground">Letter or order</dt><dd>{approval.reference}</dd>
            <dt className="text-muted-foreground">For</dt><dd>{approval.provider}, {REGIONS[approval.region]}</dd>
            <dt className="text-muted-foreground">Recorded by</dt><dd>{approval.recordedBy}, {formatIST(approval.recordedAt)}</dd>
          </dl>
          <Button variant="outline" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>Withdraw the approval</Button>
          {withdraw.isError && <p role="alert" className="text-destructive">{withdraw.error.message}</p>}
        </>
      ) : (
        <p className="rounded-md border p-3">None is on record, so nothing is sent.</p>
      )}
      <RecordForm provider={provider} replaces={Boolean(approval)} />
    </section>
  );
}

function RecordForm({ provider, replaces }: { provider: string; replaces: boolean }) {
  const id = useId();
  const record = useRecordApproval();
  const [form, setForm] = useState({ approvedBy: '', reference: '', approvedOn: '', region: '' });
  const field = (name: keyof typeof form) => ({
    id: `${id}-${name}`, value: form[name], required: true,
    onChange: (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [name]: event.target.value }),
  });
  return (
    <form
      className="max-w-md space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        record.mutate(form as Approval, { onSuccess: () => setForm({ approvedBy: '', reference: '', approvedOn: '', region: '' }) });
      }}
    >
      <h3 className="font-medium">{replaces ? 'Record a newer approval in its place' : 'Record the approval'}</h3>
      <div className="space-y-1"><Label htmlFor={`${id}-approvedBy`}>Name and rank of who approved it</Label><Input {...field('approvedBy')} minLength={3} maxLength={200} /></div>
      <div className="space-y-1"><Label htmlFor={`${id}-reference`}>Number of the letter or order</Label><Input {...field('reference')} minLength={3} maxLength={200} /></div>
      <div className="space-y-1"><Label htmlFor={`${id}-approvedOn`}>Date of the letter or order</Label><Input {...field('approvedOn')} type="date" /></div>
      <div className="space-y-1">
        <Label htmlFor={`${id}-region`}>Where {provider} may process it</Label>
        <NativeSelect {...field('region')}>
          <option value="">Choose what the letter says</option>
          {Object.entries(REGIONS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </NativeSelect>
      </div>
      {record.isError && <p role="alert" className="text-destructive">{record.error.message}</p>}
      <Button type="submit" disabled={record.isPending || Object.values(form).some((value) => !value.trim())}>{record.isPending ? 'Saving...' : 'Record it'}</Button>
    </form>
  );
}
