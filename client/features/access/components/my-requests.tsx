import type { UseQueryResult } from '@tanstack/react-query';
import type { AccessRequest } from '../types';
import { at, caseName, inWords } from '../words';
import { ConfirmButton } from './confirm-button';
import { ListState } from './list-state';

export function MyRequests({
  query,
  busy,
  onWithdraw,
}: {
  query: UseQueryResult<AccessRequest[]>;
  busy: boolean;
  onWithdraw: (id: string) => void;
}) {
  return (
    <ListState query={query} empty="You have not asked for any file.">
      {(requests) => (
        <ul className="divide-y">
          {requests.map((request) => {
            const open = request.status === 'PENDING' || request.status === 'IN_REVIEW';
            return (
              <li key={request.id} className="space-y-1 py-4 first:pt-0">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <h2 className="text-base font-semibold">For {caseName(request.linkedCase)}</h2>
                  <p className="text-sm">{inWords(request.status)}</p>
                </div>
                <p className="text-sm text-muted-foreground">
                  Sent {at(request.requestedAt)}{open ? `, answer due ${at(request.slaDueAt)}` : ''}
                </p>
                <ul className="text-sm">
                  {request.items.map((file) => (
                    <li key={file.id} className="py-1">
                      <span className="break-all">{file.originalFileName}</span>: {inWords(file.status).toLowerCase()}
                      {file.decisionReason && <span className="block text-muted-foreground">“{file.decisionReason}”</span>}
                    </li>
                  ))}
                </ul>
                {request.items.some((f) => f.status === 'INFO_REQUESTED') && open && (
                  <p className="text-sm text-attention">To answer, withdraw this and send a new request with the details.</p>
                )}
                {open && (
                  <ConfirmButton label="Withdraw" confirm="Withdraw request" busy={busy} onConfirm={() => onWithdraw(request.id)} />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </ListState>
  );
}
