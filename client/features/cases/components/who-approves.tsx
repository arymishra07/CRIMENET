'use client';

import { useQuery } from '@tanstack/react-query';
import { read } from '@/lib/api/send';
import { roleName } from '@/lib/roles';
import { Note } from './states';

/** Says who could give an approval that waits. Whoever reads it is never among them. */
export function WhoApproves({ caseId }: { caseId: string }) {
  const { data } = useQuery({
    queryKey: ['approvers', caseId],
    queryFn: () => read<Array<{ name: string; role: string }>>('/api/cases/{caseId}/approvers', { caseId }, Array.isArray),
    retry: false,
  });
  // Not loaded: the approval waits all the same, and the server says so when it is tried.
  if (!data) return null;
  if (data.length === 0) return <Note>Besides you, no supervisor or station head can approve in this case. It waits until one is appointed.</Note>;
  return <Note>Can be approved by {data.map(({ name, role }) => `${name}, ${roleName(role)}`).join('; ')}.</Note>;
}
