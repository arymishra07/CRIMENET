'use client';

import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { requestFile, type FileRequest, type Purpose } from '../api/find';

const SHORTEST_REASON = 20;

/** Asks for one file that a search turned up. The decision belongs to the people on that case. */
export function RequestFileForm({
  evidenceFileId,
  linkedCaseId,
  purposeCode,
}: {
  evidenceFileId: string;
  linkedCaseId: string;
  purposeCode: Purpose;
}) {
  const reasonId = useId();
  const client = useQueryClient();
  const [reason, setReason] = useState('');
  const [level, setLevel] = useState<FileRequest['items'][number]['requestedLevel']>('VIEW');
  const [urgency, setUrgency] = useState<FileRequest['urgency']>('ROUTINE');

  const send = useMutation({
    mutationFn: () =>
      requestFile({
        linkedCaseId,
        purposeCode,
        urgency,
        justification: reason.trim(),
        items: [{ evidenceFileId, requestedLevel: level }],
      }),
    onSuccess: () => client.invalidateQueries({ queryKey: ['access'] }),
  });

  if (send.isSuccess) {
    return (
      <p role="status" className="border-l-2 border-verified pl-3">
        Request sent. Its answer appears under My requests.
      </p>
    );
  }

  return (
    <form
      className="space-y-2 pt-2"
      onSubmit={(event) => {
        event.preventDefault();
        send.mutate();
      }}
    >
      <label htmlFor={reasonId} className="block font-medium">
        Why do you need it?
      </label>
      <Textarea
        id={reasonId}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        maxLength={2000}
        rows={3}
      />
      <p className="text-muted-foreground">
        At least {SHORTEST_REASON} characters. The person deciding reads this, and it is kept in the audit log.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <NativeSelect
          aria-label="What you need to do with it"
          value={level}
          onChange={(event) => setLevel(event.target.value as typeof level)}
        >
          <NativeSelectOption value="VIEW">View on screen</NativeSelectOption>
          <NativeSelectOption value="DOWNLOAD">Download a copy</NativeSelectOption>
        </NativeSelect>
        <NativeSelect
          aria-label="How soon"
          value={urgency}
          onChange={(event) => setUrgency(event.target.value as typeof urgency)}
        >
          <NativeSelectOption value="ROUTINE">Routine</NativeSelectOption>
          <NativeSelectOption value="URGENT">Urgent</NativeSelectOption>
        </NativeSelect>
        <Button type="submit" size="sm" disabled={send.isPending || reason.trim().length < SHORTEST_REASON}>
          {send.isPending ? 'Sending…' : 'Send request'}
        </Button>
      </div>
      {send.isError && (
        <p role="alert" className="border-l-2 border-threat pl-3">
          {send.error.message}
        </p>
      )}
    </form>
  );
}
