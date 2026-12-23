'use client';

import { useState } from 'react';
import { Search } from 'lucide-react';
import { LongTable } from '@/components/records/long-table';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { count, some } from '@/lib/ist';
import type { AccountRow } from '../api/use-money';
import { rupees } from '../lib/words';

/** Every account of the case with what came in and what went out, the busiest first. */
export function AccountsTable({ accounts, truncated, chosen, onChoose }: { accounts: AccountRow[]; truncated: boolean; chosen: string; onChoose: (id: string) => void }) {
  const [words, setWords] = useState('');
  const wanted = words.trim().toLowerCase();
  const found = wanted ? accounts.filter((a) => `${a.label} ${a.bank ?? ''}`.toLowerCase().includes(wanted)) : accounts;
  return (
    <section aria-label="Accounts in this case" className="space-y-2.5">
      <h2 className="text-sm font-semibold">{some(accounts.length, 'account')} in these files</h2>
      <label className="relative block">
        <span className="sr-only">Find an account</span>
        <Search aria-hidden="true" className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input type="search" value={words} onChange={(event) => setWords(event.target.value)} placeholder="Account number or bank" className="pl-8" />
      </label>
      {truncated && <p role="note" className="text-sm">Only the {count(accounts.length)} busiest accounts are here; this case has more. The others are under All transfers.</p>}
      {found.length === 0 ? <p className="text-sm text-muted-foreground">No account in this case contains &quot;{words.trim()}&quot;.</p> : (
        <div className="max-h-80 overflow-y-auto lg:max-h-[38rem]">
          <LongTable key={wanted} label="Accounts" rows={found} keyOf={(a) => a.id} chosen={(a) => a.id === chosen} columns={[
            { head: 'Account', cell: (a) => (a.protected ? 'Protected account' : (
              <>
                <Button variant="link" size="xs" aria-pressed={a.id === chosen} className="h-auto px-0 font-mono text-[13px]" onClick={() => onChoose(a.id)}>{a.label}</Button>
                {a.bank && <span className="block text-xs text-muted-foreground">{a.bank}</span>}
              </>
            )) },
            { head: 'Came in', figure: true, cell: (a) => rupees(a.moneyIn) },
            { head: 'Went out', figure: true, cell: (a) => rupees(a.moneyOut) },
          ]} />
        </div>
      )}
    </section>
  );
}
