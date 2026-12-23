"use client";

import Link from 'next/link';
import { EmptyState } from '@/components/sentinel/core/empty-state';
import { faceImageUrl } from '@/features/cases/api/case-faces';
import { humanise } from '@/features/cases/lib/format';
import type { FaceRecord } from '../api/types';

/** The faces officers have put to this person, each leading back to the case it was found in. */
export function FaceGallery({ faces, withheld }: { faces: FaceRecord[]; withheld?: boolean }) {
  if (faces.length === 0) {
    return <EmptyState title="No face records" description="No face record is linked to this person in cases you can read." />;
  }
  return (
    <ul className="divide-y">
      {faces.map((face) => (
        <li key={face.id} className="flex gap-4 py-4 text-sm">
          {withheld ? (
            <p className="flex size-24 items-center text-xs text-muted-foreground">Picture withheld</p>
          ) : (
            // A watermarked picture made for this viewer; it must not pass through an image cache.
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={faceImageUrl(face.id)}
              alt={`Face found in ${face.fileName}`}
              className="size-24 rounded-md border object-cover"
            />
          )}
          <div className="min-w-0 space-y-1">
            <p className="break-all font-medium">{face.fileName}</p>
            <p className="text-muted-foreground">
              {face.status === 'CONFIRMED' ? 'Confirmed by an officer' : 'Not confirmed'} ·{' '}
              {humanise(face.sourceKind)} · added {face.createdAt.slice(0, 10)}
              {face.restored ? ' · restored image' : ''}
            </p>
            <Link href={`/cases/${face.caseId}`} className="text-primary hover:underline">
              Open the case
            </Link>
          </div>
        </li>
      ))}
    </ul>
  );
}

export default FaceGallery;
