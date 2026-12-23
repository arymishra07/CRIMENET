'use client';

import React from 'react';
import { AlertTriangle, Building2, Calendar, Clock, Gavel, Scale, ShieldAlert, Users, type LucideIcon } from 'lucide-react';
import type { CaseDetails, CaseOfficer, OffenceSectionItem } from '../../api/case-overview';
import { formatIST, humanise, sectionName } from '../../lib/format';
import { ChangeSections } from './change-sections';

export interface CaseHeaderProps {
  details: CaseDetails;
  sections: OffenceSectionItem[];
  officers: CaseOfficer[];
  canWrite?: boolean;
  className?: string;
}

/** One fact about the case: a small label with its icon, then the value. */
function Fact({ icon: Icon, label, children }: { icon: LucideIcon; label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 space-y-1">
      <div className="flex items-center gap-1.5 text-[13px] leading-[18px] text-muted-foreground">
        <Icon className="size-3.5 text-primary" aria-hidden="true" />
        <span>{label}</span>
      </div>
      <div className="text-[15px] leading-[23px] text-foreground">{children}</div>
    </div>
  );
}

const initials = (name: string) =>
  name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word.charAt(0).toUpperCase()).join('');

export function CaseHeader({ details, sections, officers, canWrite = false, className = '' }: CaseHeaderProps) {
  const station = details.policeStation;

  return (
    <div className={`space-y-5 rounded-xl border bg-card p-5 ${className}`}>
      <div className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-4">
        <Fact icon={Building2} label="Police station">
          <span className="font-medium">{station ? station.name : 'Police station not recorded'}</span>
          {station && <span className="block text-xs text-muted-foreground">{station.district}, {station.state}</span>}
        </Fact>
        <Fact icon={Calendar} label="Registered">
          <span className="font-medium">{formatIST(details.registeredAt)}</span>
        </Fact>
        <Fact icon={Clock} label="Occurred">
          <span className="font-medium">{formatIST(details.occurredAt)}</span>
        </Fact>
        <Fact icon={Gavel} label="Offence type">
          <span className="font-medium">{humanise(details.offenseType)}</span>
        </Fact>
      </div>

      <div className="grid gap-x-6 gap-y-4 border-t pt-4 lg:grid-cols-[minmax(0,1fr)_auto]">
        <Fact icon={Scale} label="Offence sections">
          {sections.length === 0 ? (
            <span className="text-muted-foreground">None recorded.</span>
          ) : (
            <span className="flex flex-wrap gap-2">
              {sections.map((section) => (
                <span key={section.id} className="inline-flex items-center gap-1.5 rounded-md border bg-background px-2.5 py-1 text-xs">
                  <span className="font-mono font-semibold text-foreground">{sectionName(section.code, section.act)}</span>
                  {section.ipcEquivalent && section.ipcEquivalent !== 'N/A' && (
                    <span className="font-mono text-[11px] text-muted-foreground">(was {sectionName(section.ipcEquivalent)})</span>
                  )}
                  <span className="text-muted-foreground">{section.title}</span>
                  {section.isHeinous && <AlertTriangle aria-label="Heinous offence" className="size-3 text-threat" />}
                  {section.isSexualOffence && (
                    <ShieldAlert aria-label="Sexual offence, identity protected" className="size-3 text-attention" />
                  )}
                </span>
              ))}
            </span>
          )}
          {canWrite && <ChangeSections caseId={details.id} sections={sections} />}
        </Fact>

        <Fact icon={Users} label="Assigned officers">
          {officers.length === 0 ? (
            <p className="text-xs text-muted-foreground">No officer is assigned.</p>
          ) : (
            <ul className="flex flex-wrap gap-2 lg:justify-end">
              {officers.map((officer) => (
                <li key={officer.id} className="flex items-center gap-2 rounded-full border bg-background py-1 pl-1 pr-3 text-xs">
                  <span aria-hidden="true" className="flex size-6 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                    {initials(officer.name)}
                  </span>
                  <span>
                    <span className="font-medium">{officer.name}</span>{' '}
                    <span className="text-muted-foreground">
                      {humanise(officer.assignmentRole)}
                      {officer.userRole ? `, ${humanise(officer.userRole)}` : ''}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Fact>
      </div>

      <p className="max-w-[75ch] border-l-4 border-primary/30 pl-4 text-[15px] leading-[23px] whitespace-pre-wrap">{details.narrative}</p>
    </div>
  );
}
