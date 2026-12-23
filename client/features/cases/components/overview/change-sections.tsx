'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { forgetNames } from '@/features/people/api/use-protection';
import { send } from '@/lib/api/send';
import type { OffenceOption } from '../../api/case-lookups';
import { OffencePicker } from '../new-case/offence-picker';

/** Changes the offence sections of a case that is registered. */
export function ChangeSections({ caseId, sections }: { caseId: string; sections: OffenceOption[] }) {
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState<OffenceOption[] | null>(null);
  const change = useMutation({
    mutationFn: (ids: string[]) => send('PATCH', '/api/cases/{id}', { id: caseId }, { offenceSectionIds: ids }),
    onSuccess: () => {
      setChosen(null);
      return forgetNames(queryClient);
    },
  });
  if (!chosen) return <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => setChosen(sections)}>Change the sections</Button>;
  return (
    <form
      className="mt-3 max-w-[75ch] space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        change.mutate(chosen.map(({ id }) => id));
      }}
    >
      <OffencePicker selected={chosen} onChange={setChosen} />
      <p className="text-[13px] leading-[18px] text-muted-foreground">
        With a section on a sexual offence, the victims of this case are protected at once. Taking a section out takes no protection away.
      </p>
      {change.error && <p role="alert" className="text-sm text-destructive">{change.error.message}</p>}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={change.isPending}>{change.isPending ? 'Saving...' : 'Save the sections'}</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => setChosen(null)}>Cancel</Button>
      </div>
    </form>
  );
}
