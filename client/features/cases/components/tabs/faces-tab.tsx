'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isInferred, unidentified } from '@/features/people/lib/identity';
import { confirmFace, facesKey, fetchFaces, rejectFace } from '../../api/case-faces';
import { useCaseOverview } from '../../api/case-overview';
import { ErrorState, LoadingState, Note } from '../states';
import { FaceRow, type PersonChoice } from './face-row';

/** The server sends no more at a time, those that wait for a decision first. */
const MOST_FACES = 100;

/** Faces found in the photographs of a case. Nobody is named until an officer says so. */
export function FacesTab({ caseId }: { caseId: string }) {
  const client = useQueryClient();
  const faces = useQuery({ queryKey: facesKey(caseId), queryFn: () => fetchFaces(caseId), retry: false });
  const overview = useCaseOverview(caseId);
  const decide = useMutation({
    mutationFn: (run: () => Promise<void>) => run(),
    // Read again either way: the screen shows what the server holds.
    onSettled: () => client.invalidateQueries({ queryKey: facesKey(caseId) }),
  });

  if (faces.isPending) return <LoadingState label="Comparing faces…" />;
  if (faces.isError) {
    return (
      <ErrorState
        title="The faces on this case could not be loaded"
        message={faces.error.message}
        onRetry={() => void faces.refetch()}
      />
    );
  }
  if (faces.data.length === 0) {
    return (
      <div className="p-4">
        <Note>No face has been found in the photographs on this case.</Note>
      </div>
    );
  }

  const people: PersonChoice[] = (overview.data?.people?.items ?? []).flatMap((person) =>
    person.personId
      ? [{
          id: person.personId,
          label: person.protected
            ? 'Protected identity (withheld)'
            : `${person.name ?? unidentified(person.personId)}${isInferred(person.identitySource) ? ' (inferred from a FIR)' : ''}`,
        }]
      : [],
  );

  return (
    <div className="space-y-2">
      <p className="max-w-prose text-sm text-muted-foreground">
        A resemblance is a lead, not an identification. Check it against other evidence before you act on it. The
        similarity figure has not been calibrated on police photographs.
      </p>
      {faces.data.length >= MOST_FACES && (
        <p role="note" className="text-sm">Only the first {MOST_FACES} faces are shown. If this case has more, they follow when you have decided about some of these.</p>
      )}
      {decide.isError && (
        <p role="alert" className="border-l-2 border-threat pl-3 text-sm">
          {decide.error.message}
        </p>
      )}
      <ul className="divide-y">
        {faces.data.map((face) => (
          <FaceRow
            key={face.id}
            face={face}
            people={people}
            busy={decide.isPending}
            onConfirm={(personId) => decide.mutate(() => confirmFace(face.id, personId))}
            onReject={(personId) => decide.mutate(() => rejectFace(face.id, personId))}
          />
        ))}
      </ul>
    </div>
  );
}
