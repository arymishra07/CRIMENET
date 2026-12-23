'use client';

import React from 'react';
import Link from 'next/link';
import { Car, CreditCard, Layers, Phone, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { InferredMark } from '@/features/people/components/inferred-mark';
import { ProtectionLine } from '@/features/people/components/person-protection';
import { unidentified } from '@/features/people/lib/identity';
import type { CaseAccount, CasePerson, CasePhone, CaseVehicle, Listed } from '../../api/case-overview';
import { humanise } from '../../lib/format';
import { Note, Panel } from '../states';

export interface EntitiesStripProps {
  people: Listed<CasePerson> | null;
  phones: Listed<CasePhone> | null;
  accounts: Listed<CaseAccount> | null;
  vehicles: Listed<CaseVehicle> | null;
}

const WITHHELD = 'Protected identity (withheld)';

function Group<T extends { key: string }>({
  title,
  icon,
  list,
  empty,
  render,
  className = '',
  listClassName = '',
}: {
  title: string;
  icon: React.ReactNode;
  list: Listed<T> | null;
  empty: string;
  render: (item: T) => React.ReactNode;
  className?: string;
  listClassName?: string;
}) {
  return (
    <div role="group" aria-label={title} className={`min-w-0 space-y-2 ${className}`}>
      <h4 className="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
        {icon}
        {title}
        {list && <span className="rounded-full bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">{list.total}</span>}
      </h4>
      {list === null ? (
        <Note>Your role cannot see this.</Note>
      ) : list.items.length === 0 ? (
        <Note>{empty}</Note>
      ) : (
        <ul className={`max-h-96 gap-2 overflow-y-auto pr-1 ${listClassName || 'grid'}`} tabIndex={0} aria-label={`${title} list`}>
          {list.items.map((item) => (
            <li key={item.key} className="space-y-0.5 rounded-lg border border-border/60 bg-muted/20 p-2.5 text-xs transition hover:border-primary/40 hover:bg-muted/40">
              {render(item)}
            </li>
          ))}
        </ul>
      )}
      {list && list.total > list.items.length && (
        <Note>
          Showing {list.items.length} of {list.total}.
        </Note>
      )}
    </div>
  );
}

export function EntitiesStrip({ people, phones, accounts, vehicles }: EntitiesStripProps) {
  return (
    <Panel title="People and identifiers on this case" icon={<Layers className="w-4 h-4 text-primary" />}>
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <Group
          title="People"
          className="md:col-span-2"
          listClassName="grid content-start sm:grid-cols-2"
          icon={<Users className="w-3.5 h-3.5" />}
          list={people}
          empty="No person is linked to this case."
          render={(p) => (
            <>
              <p className="font-semibold text-sm text-foreground">
                {p.protected && !p.shown ? WITHHELD : (p.name ?? unidentified(p.personId ?? p.key))}
              </p>
              <ProtectionLine mark={p.mark} hidden={p.protected && !p.shown} shown={p.shown} sameName={p.sameName} />
              <InferredMark source={p.identitySource} />
              {p.aliases.length > 0 && <p className="text-muted-foreground">aka {p.aliases.join(', ')}</p>}
              <div className="flex flex-wrap items-center gap-1.5">
                {p.roles.map((role) => (
                  <Badge key={role} variant="outline" className="text-[10px]">
                    {humanise(role)}
                  </Badge>
                ))}
                {p.personId && (
                  <Link href={`/people/${p.personId}`} className="ml-auto text-primary hover:underline">
                    Profile
                  </Link>
                )}
              </div>
            </>
          )}
        />
        <Group
          title="Phones"
          icon={<Phone className="w-3.5 h-3.5" />}
          list={phones}
          empty="No call records are imported for this case."
          render={(p) => (
            <>
              <p className="font-mono font-semibold text-sm text-foreground">
                {p.protected ? WITHHELD : (p.number ?? 'Number not recorded')}
              </p>
              <p className="text-muted-foreground">
                Call records: {p.callCount}
                {p.carrier ? `, ${p.carrier}` : ''}
              </p>
            </>
          )}
        />
        <Group
          title="Accounts"
          icon={<CreditCard className="w-3.5 h-3.5" />}
          list={accounts}
          empty="No transactions are imported for this case."
          render={(a) => (
            <>
              <p className="font-mono font-semibold text-sm text-foreground break-all">
                {a.protected ? WITHHELD : (a.accountNumber ?? 'Account number not recorded')}
              </p>
              <p className="text-muted-foreground">
                Transactions: {a.transactionCount}
                {a.bankName ? `, ${a.bankName}` : ''}
              </p>
            </>
          )}
        />
        <Group
          title="Vehicles"
          className="md:col-span-2 lg:col-span-4"
          icon={<Car className="w-3.5 h-3.5" />}
          list={vehicles}
          empty="No vehicle is recorded from this case's evidence."
          render={(v) => (
            <>
              <p className="font-mono font-bold text-sm text-foreground">
                {v.protected ? WITHHELD : (v.plateNumber ?? 'Plate not recorded')}
              </p>
              {v.vehicleType && <p className="text-muted-foreground">{v.vehicleType}</p>}
              {v.ownerName && <p className="text-muted-foreground">Owner: {v.ownerName}</p>}
              {!v.protected && (
                <p className="text-muted-foreground">
                  {v.ownershipConfirmed ? 'Ownership confirmed' : 'Ownership not confirmed'}
                </p>
              )}
            </>
          )}
        />
      </div>
    </Panel>
  );
}
