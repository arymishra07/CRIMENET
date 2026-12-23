'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { useCan } from '@/lib/hooks/use-can';
import { overviewKey, type CaseOfficer } from '../../api/case-overview';
import { addOfficer, fetchCandidates, removeOfficer, type TeamRole } from '../../api/case-team';

const ROLE_WORDS: Record<string, string> = {
  OWNER: 'Owner',
  CO_INVESTIGATOR: 'Co-investigator',
  VIEWER: 'Can read only',
  UPLOAD_ONLY: 'Can only hand files in',
};

/** Adding and removing officers. The header already lists them, so only someone who may assign gets this. */
export function CaseTeam({ caseId, officers }: { caseId: string; officers: CaseOfficer[] }) {
  const client = useQueryClient();
  const mayAssign = useCan('case', 'assign');
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState<TeamRole>('CO_INVESTIGATOR');
  const [removing, setRemoving] = useState<string | null>(null);

  const candidates = useQuery({
    queryKey: ['case-team', caseId],
    queryFn: () => fetchCandidates(caseId),
    enabled: mayAssign,
    retry: false,
  });

  const change = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
    onSuccess: () => {
      setUserId('');
      setRemoving(null);
    },
    // The list is read again either way, so it shows what the server holds.
    onSettled: () =>
      Promise.all([
        client.invalidateQueries({ queryKey: ['case-team', caseId] }),
        client.invalidateQueries({ queryKey: overviewKey(caseId) }),
      ]),
  });

  if (!mayAssign) return null;
  const uploadsOnly = candidates.data?.find((person) => person.id === userId)?.role === 'UPLOADER';

  return (
    <section aria-label="Case team" className="space-y-3 rounded-xl border bg-card p-4 text-sm">
      <h2 className="text-base font-semibold">Case team</h2>
      {officers.length === 0 ? (
        <p className="text-muted-foreground">No officer is assigned to this case.</p>
      ) : (
        <ul className="divide-y">
          {officers.map((officer) => (
            <li key={officer.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>
                {officer.name}
                <span className="block text-muted-foreground">
                  {ROLE_WORDS[officer.assignmentRole] ?? officer.assignmentRole}
                </span>
              </span>
              {removing === officer.id ? (
                <span className="flex gap-2">
                  <Button
                    size="sm"
                    variant="destructive"
                    disabled={change.isPending}
                    onClick={() => change.mutate(() => removeOfficer(caseId, officer.id))}
                  >
                    Remove {officer.name}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setRemoving(null)}>
                    Keep
                  </Button>
                </span>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => setRemoving(officer.id)}>
                  Remove
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      {candidates.data && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (userId) change.mutate(() => addOfficer(caseId, userId, role));
          }}
        >
          <NativeSelect aria-label="Officer to add" value={userId} onChange={(e) => setUserId(e.target.value)}>
            <NativeSelectOption value="">
              {candidates.data.length === 0 ? 'No other officer at this station' : 'Choose an officer…'}
            </NativeSelectOption>
            {candidates.data.map((person) => (
              <NativeSelectOption key={person.id} value={person.id}>
                {person.name}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          {uploadsOnly ? <span>Can only hand files in</span> : <NativeSelect aria-label="Their part" value={role} onChange={(e) => setRole(e.target.value as TeamRole)}>
            <NativeSelectOption value="CO_INVESTIGATOR">Co-investigator</NativeSelectOption>
            <NativeSelectOption value="VIEWER">Can read only</NativeSelectOption>
            <NativeSelectOption value="OWNER">Owner</NativeSelectOption>
          </NativeSelect>}
          <Button type="submit" size="sm" disabled={!userId || change.isPending}>
            Add to case
          </Button>
        </form>
      )}
      {candidates.isError && (
        <p role="alert" className="border-l-2 border-threat pl-3">
          Could not load the officers: {candidates.error.message}
        </p>
      )}
      {change.isError && (
        <p role="alert" className="border-l-2 border-threat pl-3">
          {change.error.message}
        </p>
      )}
    </section>
  );
}
