'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { IndianRupee, Landmark } from 'lucide-react';
import { PageFrame } from '@/components/app-shell/page-frame';
import { CaseBar, PickCaseHint } from '@/components/app-shell/pick-case-hint';
import { SourceSheet } from '@/components/record-source';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { CasePicker } from '@/features/cases/components/case-picker';
import { ErrorState } from '@/features/cases/components/states';
import { useAddress } from '@/lib/hooks/use-address';
import { useAccounts, useMoneyMap } from '../api/use-money';
import { TRANSFER_KEYS, type Choose, type Get } from '../lib/words';
import { AccountDetail } from './account-detail';
import { AccountsTable } from './accounts-table';
import { TransferList } from './transfer-list';
import { handlesOf, UpiGraph } from './upi-graph';

function Money({ caseId, get, choose }: { caseId: string; get: Get; choose: Choose }) {
  const accounts = useAccounts(caseId);
  const map = useMoneyMap(caseId);
  const [openFile, setOpenFile] = useState<string | null>(null);

  if (accounts.error) return <ErrorState title="The transfers could not be loaded." message={accounts.error.message} onRetry={() => void accounts.refetch()} />;
  if (!accounts.data) return <p role="status" className="text-sm text-muted-foreground">Reading the transfers...</p>;
  const rows = accounts.data.rows;
  if (rows.length === 0) {
    return (
      <div className="rounded-xl border bg-card px-6 py-12 text-center">
        <h2 className="text-base font-semibold">This case has no bank transfers yet</h2>
        <p className="mt-1 text-sm text-muted-foreground">Add a bank statement under Evidence and import its rows. Then its money can be followed here.</p>
        <Link href={`/cases/${caseId}`} className="mt-3 inline-block text-sm font-medium text-primary underline">Open the case</Link>
      </div>
    );
  }

  const names = new Map(rows.map((account) => [account.id, account.label]));
  const nameOf = (id: string) => names.get(id) ?? 'An account not named here';
  const handles = map.data ? handlesOf(map.data) : new Map<string, { label: string }[]>();
  // The busiest account that may be named is open from the start.
  const account = rows.find((row) => row.id === get('account') && !row.protected) ?? rows.find((row) => !row.protected);
  const show = (id: string) => choose({ account: id, tab: null });
  const tab = get('tab') || 'account';

  return (
    <>
      <Tabs value={tab} onValueChange={(next) => choose({ tab: next === 'account' ? null : String(next) })} className="gap-5">
        <TabsList className="group-data-horizontal/tabs:h-9">
          <TabsTrigger value="account" className="flex-none px-3">An account</TabsTrigger>
          <TabsTrigger value="transfers" className="flex-none px-3">All transfers</TabsTrigger>
        </TabsList>
        <TabsContent value="account" className="space-y-6">
          {tab === 'account' && (
            <>
              <div className="grid gap-6 lg:grid-cols-[24rem_minmax(0,1fr)]">
                <AccountsTable accounts={rows} truncated={accounts.data.truncated} chosen={account?.id ?? ''} onChoose={show} />
                {account ? (
                  <AccountDetail key={account.id} caseId={caseId} account={account} nameOf={nameOf} get={get} choose={choose} onOpenFile={setOpenFile}
                    handles={(handles.get(account.id) ?? []).map((handle) => handle.label)} />
                ) : <p className="text-sm text-muted-foreground">Every account of this case belongs to a protected person and is not named.</p>}
              </div>
              {map.error ? <ErrorState title="The UPI handles could not be loaded." message={map.error.message} onRetry={() => void map.refetch()} />
                : map.data && <UpiGraph map={map.data} chosen={account?.id ?? ''} onChoose={show} />}
            </>
          )}
        </TabsContent>
        <TabsContent value="transfers">{tab === 'transfers' && <TransferList caseId={caseId} accounts={rows} get={get} choose={choose} onOpenFile={setOpenFile} />}</TabsContent>
      </Tabs>
      <SourceSheet evidenceId={openFile} onClose={() => setOpenFile(null)} />
    </>
  );
}

/** Everything that belongs to one case leaves the address when another is chosen. */
const LEFT_BEHIND = ['account', 'tab', 'steps', 'least', ...TRANSFER_KEYS];

export function MoneyWorkspace() {
  const t = useTranslations('Money');
  const { get, choose } = useAddress();
  const caseId = get('caseId');

  return (
    <PageFrame title={t('title')} description="What came into an account, what went out and where it went next. Every line names its file and row." icon={IndianRupee}>
      <CaseBar>
        <CasePicker value={caseId} onChange={(next) => choose({ ...Object.fromEntries(LEFT_BEHIND.map((key) => [key, null])), caseId: next })} />
      </CaseBar>
      {caseId ? (
        <Money key={caseId} caseId={caseId} get={get} choose={choose} />
      ) : (
        <PickCaseHint icon={Landmark} title="See where a case's money went" steps={['Choose a case', 'Pick an account', 'Follow the transfers in and out']} />
      )}
    </PageFrame>
  );
}
