"use client";

import React, { useState } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ChainIntegrityCard } from '@/features/security/components/overview/chain-integrity-card';
import { SecurityStats } from '@/features/security/components/overview/security-stats';
import { AuditExplorer } from '@/features/security/components/explorer/audit-explorer';
import { SecurityAlerts } from '@/features/security/components/alerts/security-alerts';
import { OutsideChanges } from '@/features/security/components/outside/outside-changes';
import { RecordingStateCard } from '@/features/security/components/outside/recording-state';
import { useCan } from '@/lib/hooks/use-can';
import { PageFrame } from '@/components/app-shell/page-frame';
import { LedgerExplorer } from '@/features/security/components/ledger/ledger-explorer';

export default function AuditLogPage() {
  const [activeTab, setActiveTab] = useState('overview');
  const canHandleAlerts = useCan('insider', 'manage');

  return (
    <PageFrame title="Audit log" description="Who did what, checked against the hash chain, and the alerts raised about it.">
      <Tabs value={activeTab} onValueChange={setActiveTab} className="w-full">
        <TabsList variant="line" className="max-w-full justify-start overflow-x-auto overflow-y-hidden">
          <TabsTrigger value="overview">Overview</TabsTrigger>
          <TabsTrigger value="explorer">Entries</TabsTrigger>
          {canHandleAlerts && <TabsTrigger value="alerts">Alerts</TabsTrigger>}
          <TabsTrigger value="outside">Outside changes</TabsTrigger>
          <TabsTrigger value="ledger">Ledger</TabsTrigger>
        </TabsList>
        
        <TabsContent value="overview" className="mt-6">
          <div className="space-y-8">
            <ChainIntegrityCard />
            <SecurityStats />
          </div>
        </TabsContent>

        <TabsContent value="explorer" className="mt-6">
          <AuditExplorer />
        </TabsContent>

        {canHandleAlerts && (
          <TabsContent value="alerts" className="mt-6">
            <SecurityAlerts />
          </TabsContent>
        )}

        <TabsContent value="outside" className="mt-6">
          <div className="space-y-6">
            <RecordingStateCard />
            <OutsideChanges />
          </div>
        </TabsContent>

        <TabsContent value="ledger" className="mt-6">
          <LedgerExplorer />
        </TabsContent>
      </Tabs>
    </PageFrame>
  );
}
