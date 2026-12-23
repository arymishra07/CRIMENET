'use client';

import Link from 'next/link';
import { useState } from 'react';
import { unidentified } from '@/features/people/lib/identity';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { faceImageUrl, type CaseFace } from '../../api/case-faces';

export interface PersonChoice {
  id: string;
  label: string;
}

interface FaceRowProps {
  face: CaseFace;
  people: PersonChoice[];
  busy: boolean;
  onConfirm: (personId: string) => void;
  onReject: (personId?: string) => void;
}

function Picture({ face }: { face: CaseFace }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return <p className="flex size-28 items-center text-xs text-muted-foreground">The picture could not be loaded.</p>;
  }
  return (
    // A watermarked picture made for this viewer; it must not pass through an image cache.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={faceImageUrl(face.id)}
      alt={`Face found in ${face.evidence.originalFileName}`}
      className="size-28 rounded-md border object-cover"
      onError={() => setFailed(true)}
    />
  );
}

/** One face, and whatever an officer may still decide about it. */
export function FaceRow({ face, people, busy, onConfirm, onReject }: FaceRowProps) {
  const [chosen, setChosen] = useState('');
  // A withheld name and a missing one both arrive as null. Protected people are never in `people` by id.
  const confirmedName = (id: string, fullName: string | null) =>
    fullName ?? (people.some((p) => p.id === id) ? unidentified(id) : 'a protected person (name withheld)');

  return (
    <li className="flex flex-col gap-4 py-4 sm:flex-row">
      <Picture face={face} />
      <div className="min-w-0 flex-1 space-y-3 text-sm">
        <p className="break-all text-muted-foreground">Found in {face.evidence.originalFileName}</p>

        {face.person ? (
          <div className="flex flex-wrap items-center gap-3">
            <p className="border-l-2 border-verified pl-3">
              Confirmed as{' '}
              <Link href={`/people/${face.person.id}`} className="font-medium text-primary hover:underline">
                {confirmedName(face.person.id, face.person.fullName)}
              </Link>
            </p>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => onReject(face.person!.id)}>
              This is not them
            </Button>
          </div>
        ) : (
          <>
            {!face.mayConfirm && <p className="text-muted-foreground">You handed in this photo or have decided about this face before, so somebody else has to confirm who it is.</p>}
            {!face.comparable && <p>This face has not been prepared for comparison yet.</p>}
            {face.comparable && face.suggestions.length === 0 && <p>No confirmed face resembles this one.</p>}
            <ul className="space-y-2">
              {face.suggestions.map((suggestion) => {
                const who = suggestion.fullName ?? unidentified(suggestion.personId);
                return (
                  <li
                    key={suggestion.personId}
                    className="flex flex-wrap items-center gap-3 border-l-2 border-attention pl-3"
                  >
                    <span>
                      May be <span className="font-medium">{who}</span>
                      <span className="text-muted-foreground">
                        {' '}
                        (similarity {suggestion.similarity.toFixed(2)}
                        {suggestion.inThisCase ? '' : ', not yet on this case'})
                      </span>
                    </span>
                    <Button size="sm" disabled={busy || !face.mayConfirm} onClick={() => onConfirm(suggestion.personId)}>
                      Yes, it is {who}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => onReject(suggestion.personId)}>
                      Not {who}
                    </Button>
                  </li>
                );
              })}
            </ul>
            <form
              className="flex flex-wrap items-center gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                if (chosen) onConfirm(chosen);
              }}
            >
              <NativeSelect aria-label="Person on this case" value={chosen} onChange={(e) => setChosen(e.target.value)}>
                <NativeSelectOption value="">
                  {people.length === 0 ? 'No person is on this case yet' : 'Name from this case…'}
                </NativeSelectOption>
                {people.map((person) => (
                  <NativeSelectOption key={person.id} value={person.id}>
                    {person.label}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <Button type="submit" size="sm" variant="outline" disabled={!chosen || busy || !face.mayConfirm}>
                Save name
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => onReject()}>
                Set aside: not usable
              </Button>
            </form>
          </>
        )}
      </div>
    </li>
  );
}
