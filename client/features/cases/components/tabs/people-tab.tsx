'use client';

import Link from 'next/link';
import { InferredMark } from '@/features/people/components/inferred-mark';
import { PersonProtection, ProtectionLine } from '@/features/people/components/person-protection';
import { unidentified } from '@/features/people/lib/identity';
import { useCaseOverview } from '../../api/case-overview';
import { humanise, protectedWords } from '../../lib/format';
import { ErrorState, LoadingState, Note } from '../states';

export function PeopleTab({ caseId }: { caseId: string }) {
  const { data, error, isPending, refetch } = useCaseOverview(caseId);

  if (isPending) return <LoadingState label="Loading people..." />;
  if (!data) {
    return <ErrorState title="The people on this case could not be loaded" message={error?.message} onRetry={() => void refetch()} />;
  }
  if (data.people === null) return <div className="p-4"><Note>Your role cannot see the people on this case.</Note></div>;
  if (data.people.items.length === 0) return <div className="p-4"><Note>No person is linked to this case.</Note></div>;

  return (
    <div className="space-y-3">
      <p className="text-sm">{protectedWords(data.people.protectedCount ?? 0)}</p>
      <ul className="divide-y rounded-lg border bg-card">
        {data.people.items.map((person) => {
          const hidden = person.protected && !person.shown;
          const name = hidden ? 'Protected identity (withheld)' : (person.name ?? unidentified(person.personId ?? person.key));
          return (
            <li key={person.key} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-3 p-4 text-sm">
              <div className="min-w-0">
                <p className="font-medium">{name}</p>
                <ProtectionLine mark={person.mark} hidden={hidden} shown={person.shown} sameName={person.sameName} />
                <InferredMark source={person.identitySource} />
                <p className="text-xs text-muted-foreground">
                  {person.roles.map(humanise).join(', ')}
                  {person.aliases.length > 0 ? `, aka ${person.aliases.join(', ')}` : ''}
                </p>
              </div>
              {person.personId && (
                <Link href={`/people/${person.personId}`} className="text-primary hover:underline">
                  Profile
                </Link>
              )}
              <PersonProtection linkId={person.key} caseId={caseId} who={name} hidden={hidden} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}
