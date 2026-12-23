"use client";

import React from 'react';
import { Car, CreditCard, Smartphone } from 'lucide-react';
import { StatusPill } from '@/components/sentinel/core/status-pill';
import { EmptyState } from '@/components/sentinel/core/empty-state';
import type { PersonAssetSet } from '../api/types';

function Claim({ confirmed, reliability, confidenceScore }: { confirmed: boolean; reliability: string; confidenceScore: number }) {
  return (
    <div className="flex flex-wrap items-center gap-2 text-[11px] text-foreground/60">
      <StatusPill status={confirmed ? 'success' : 'warning'} label={confirmed ? 'CONFIRMED' : 'UNCONFIRMED'} />
      <span>Source reliability: {reliability}</span>
      <span title="Set by a rule for the kind of source. Not measured accuracy.">Rule-of-thumb score: {Math.round(confidenceScore * 100)}%</span>
    </div>
  );
}

const card = 'space-y-2 rounded-lg border border-foreground/15 bg-background p-4';
const day = (iso: string) => iso.slice(0, 10);

export function PersonAssets({ assets }: { assets: PersonAssetSet }) {
  const { phones, bankAccounts, vehicles } = assets;
  if (phones.length + bankAccounts.length + vehicles.length === 0) {
    return (
      <EmptyState title="No assets to show" description="No phone, bank account or vehicle is linked to this person in records you can read." />
    );
  }
  return (
    <div className="space-y-3">
      {phones.map((phone) => (
        <div key={phone.ownershipId} className={card}>
          <h4 className="flex items-center gap-2 font-mono text-sm font-semibold">
            <Smartphone className="w-4 h-4 text-primary" /> {phone.number}
          </h4>
          <p className="text-xs text-foreground/60">Carrier: {phone.carrier ?? 'Not recorded'}</p>
          <Claim {...phone} />
          {phone.devices.length > 0 && (
            <ul className="space-y-1 font-mono text-[11px] text-foreground/70">
              {phone.devices.map((device) => (
                <li key={`${device.imei}-${device.firstSeen}`}>
                  IMEI {device.imei}
                  {device.imsi ? ` · IMSI ${device.imsi}` : ''} · {day(device.firstSeen)} to {day(device.lastSeen)}
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
      {bankAccounts.map((account) => (
        <div key={account.ownershipId} className={card}>
          <h4 className="flex items-center gap-2 font-mono text-sm font-semibold">
            <CreditCard className="w-4 h-4 text-primary" /> {account.accountNumber}
          </h4>
          <p className="text-xs text-foreground/60">
            {account.bankName} · IFSC {account.ifsc} · Holder: {account.holderName ?? 'Not recorded'}
          </p>
          {account.paymentHandles.length > 0 && (
            <p className="font-mono text-[11px] text-foreground/70">UPI: {account.paymentHandles.join(', ')}</p>
          )}
          <Claim {...account} />
        </div>
      ))}
      {vehicles.map((vehicle) => (
        <div key={vehicle.ownershipId} className={card}>
          <h4 className="flex items-center gap-2 font-mono text-sm font-semibold">
            <Car className="w-4 h-4 text-primary" /> {vehicle.plateNumber}
          </h4>
          <p className="text-xs text-foreground/60">Type: {vehicle.vehicleType ?? 'Not recorded'}</p>
          <Claim {...vehicle} />
        </div>
      ))}
    </div>
  );
}

export default PersonAssets;
