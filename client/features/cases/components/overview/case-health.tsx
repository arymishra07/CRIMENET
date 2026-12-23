'use client';

import React from 'react';
import { Activity } from 'lucide-react';
import type { CaseOverviewData } from '../../api/case-overview';
import { humanise } from '../../lib/format';
import { Note, Panel } from '../states';

export interface CaseHealthProps {
  evidence: CaseOverviewData['evidence'];
  pendingReviews: number | null;
}

export function CaseHealth({ evidence, pendingReviews }: CaseHealthProps) {
  return (
    <Panel title="Evidence and reviews" icon={<Activity className="w-4 h-4 text-primary" />}>
      <div className="space-y-2">
        <h4 className="text-xs font-semibold text-muted-foreground">Evidence files</h4>
        {evidence === null ? (
          <Note>Your role cannot see evidence.</Note>
        ) : evidence.total === 0 ? (
          <Note>No evidence has been uploaded to this case.</Note>
        ) : (
          <dl className="text-xs space-y-1">
            <div className="flex justify-between font-semibold text-foreground">
              <dt>Total</dt>
              <dd>{evidence.total}</dd>
            </div>
            {Object.entries(evidence.byStatus).map(([status, count]) => (
              <div key={status} className="flex justify-between text-muted-foreground">
                <dt>{humanise(status)}</dt>
                <dd>{count}</dd>
              </div>
            ))}
          </dl>
        )}
        {Boolean(evidence?.waiting) && <Note>{evidence!.waiting} of these {evidence!.waiting === 1 ? 'is' : 'are'} not proof yet: nobody has said whether {evidence!.waiting === 1 ? 'it is' : 'they are'} an FIR.</Note>}
        {Boolean(evidence?.fir) && <Note>Apart from these: {evidence!.fir} FIR {evidence!.fir === 1 ? 'file' : 'files'} (the complaint, not evidence).</Note>}
        {Boolean(evidence?.looksLikeFir) && (
          <Note>{evidence!.looksLikeFir} {evidence!.looksLikeFir === 1 ? 'file looks' : 'files look'} like an FIR and {evidence!.looksLikeFir === 1 ? 'waits' : 'wait'} for the answer of an officer.</Note>
        )}
      </div>

      <div className="space-y-1 border-t border-border/40 pt-3">
        <h4 className="text-xs font-semibold text-muted-foreground">Identity match reviews</h4>
        {pendingReviews === null ? (
          <Note>Your role cannot see reviews.</Note>
        ) : (
          <p className="text-xs text-foreground">{pendingReviews} pending</p>
        )}
      </div>
    </Panel>
  );
}
