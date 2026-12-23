'use client';

import { useState } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import type { AccessGrant } from '../types';
import { at, caseName } from '../words';
import { ConfirmButton } from './confirm-button';
import { GrantedFile } from './granted-file';
import { ListState } from './list-state';

export function MyGrants({
  query,
  busy,
  onEnd,
}: {
  query: UseQueryResult<AccessGrant[]>;
  busy: boolean;
  onEnd: (id: string) => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const openGrant = query.data?.find((grant) => grant.id === open && grant.evidenceFileId);

  return (
    <>
    <ListState query={query} empty="No file from another case is open to you right now.">
      {(grants) => (
        <ul className="divide-y">
          {grants.map((grant) => (
            <li key={grant.id} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0">
              <div className="text-sm">
                <p className="font-medium break-all">{grant.fileName ?? 'Whole case'}</p>
                <p className="text-muted-foreground">
                  {grant.originatingCase ? `From ${caseName(grant.originatingCase)}. ` : ''}
                  {grant.level === 'DOWNLOAD' ? 'View and download' : 'View only'} until {at(grant.expiresAt)}.
                </p>
                <p className="text-muted-foreground">
                  Opened {grant.viewCount} of {grant.maxViews} times
                  {grant.level === 'DOWNLOAD' ? `, downloaded ${grant.downloadCount} of ${grant.maxDownloads}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {grant.evidenceFileId && (
                  <Button size="sm" onClick={() => setOpen(grant.id)}>
                    Open file
                  </Button>
                )}
                <ConfirmButton label="Give up access" confirm="End my access" busy={busy} onConfirm={() => onEnd(grant.id)} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </ListState>
    {/* Only while the grant is listed: once it ends or is given up, the viewer closes with it. */}
    <GrantedFile
      fileId={openGrant?.evidenceFileId ?? null}
      title={openGrant?.fileName ?? 'File'}
      onClose={() => {
        setOpen(null);
        // The view just taken is counted on the grant, so the list is read again.
        void query.refetch();
      }}
    />
    </>
  );
}
