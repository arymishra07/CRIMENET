'use client';

import { useState } from 'react';
import { AlertCircle, Check, Film, Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Progress } from '@/components/ui/progress';
import { useRecordingUploads, useSendings, type RecordingUpload, type Sending } from '../../api/recording-upload';

const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });
const size = (bytes: number) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(2)} GB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`);

type Tone = 'plain' | 'attention' | 'bad';
const TONE: Record<Tone, string> = { plain: 'text-muted-foreground', attention: 'text-attention', bad: 'text-destructive' };

function wordsFor(upload: RecordingUpload, sending: Sending | undefined): { tone: Tone; text: string } {
  const { evidence } = upload;
  if (upload.state === 'RECORDED' && evidence) {
    if (evidence.scanState === 'QUARANTINED') return { tone: 'bad', text: 'Quarantined: the virus scanner flagged this file. It will not be opened or processed.' };
    const known = evidence.duplicate ? 'Already on this case. No second copy was added.' : 'Checked and added to the case.';
    if (evidence.scanState === 'TOO_LARGE_FOR_SCANNER') {
      return { tone: 'attention', text: `${known} It is too large for the virus scanner, so nobody can download it. Its times and pictures are read in a closed-off reader and can be seen here.` };
    }
    if (evidence.locked) return { tone: 'attention', text: `${known} It stays locked until a virus scan has cleared it.` };
    return { tone: evidence.duplicate ? 'attention' : 'plain', text: known };
  }
  // An account that only hands files in is told no more, and has a receipt.
  if (upload.state === 'RECORDED') return { tone: 'plain', text: 'Checked and handed in. The receipt is in your list.' };
  if (upload.state === 'FAILED') return { tone: 'bad', text: `Not added. ${upload.problem ?? 'The check failed.'}` };
  if (upload.state === 'EXPIRED') return { tone: 'bad', text: 'Not added. The time for this upload ran out before all of it had arrived. Send it again.' };
  if (upload.state === 'CHECKING' || sending?.phase === 'sent') return { tone: 'plain', text: 'All of it has arrived and is being checked. It is not evidence yet. You can close this page.' };
  const share = `${size(sending?.done ?? 0)} of ${size(upload.sizeBytes)}`;
  switch (sending?.phase) {
    case 'comparing': return { tone: 'plain', text: `Making sure this is the same file. ${size(sending.done)} compared.` };
    case 'sending': return { tone: 'plain', text: `Sending: ${share}. Keep this tab open.` };
    case 'waiting': return { tone: 'attention', text: `${share} sent. ${sending.problem} Trying again on its own.` };
    case 'paused': return sending.problem ? { tone: 'bad', text: `Stopped at ${share}. ${sending.problem}` } : { tone: 'attention', text: `Paused at ${share}.` };
  }
  return {
    tone: 'attention',
    text: `This upload stopped because its tab was closed. ${upload.arrivedParts} of ${upload.partCount} parts have arrived and are kept until ${when.format(new Date(upload.endsAt))}. Choose the same file again to go on.`,
  };
}

function Icon({ upload, tone, busy }: { upload: RecordingUpload; tone: Tone; busy: boolean }) {
  if (busy) return <Loader2 aria-hidden className="h-4 w-4 animate-spin" />;
  if (tone === 'bad') return <AlertCircle aria-hidden className="h-4 w-4 text-destructive" />;
  if (upload.state !== 'RECORDED') return <Film aria-hidden className="h-4 w-4 text-muted-foreground" />;
  return tone === 'attention' ? <ShieldAlert aria-hidden className="h-4 w-4 text-attention" /> : <Check aria-hidden className="h-4 w-4 text-verified" />;
}

function ChooseAgain({ upload, onFile }: { upload: RecordingUpload; onFile: (file: File) => void }) {
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <>
      <label className="inline-flex h-8 cursor-pointer items-center rounded-md border bg-background px-3 text-xs font-medium focus-within:border-primary">
        Choose the file
        <input
          type="file"
          className="sr-only"
          aria-label={`Choose ${upload.fileName} again`}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            const same = file.size === upload.sizeBytes;
            setProblem(same ? null : 'This is another file: its size is different.');
            if (same) onFile(file);
          }}
        />
      </label>
      {problem && <p role="alert" className="w-full text-xs text-destructive">{problem}</p>}
    </>
  );
}

/** Large recordings on their way in. Shown also with the upload box closed, so that an unfinished one is not forgotten. */
export function RecordingUploads({ caseId }: { caseId: string }) {
  const { uploads, cancel, pause, goOn } = useRecordingUploads(caseId);
  const sendings = useSendings();
  const listed = uploads.filter(({ state }) => state !== 'CANCELLED');
  if (listed.length === 0) return null;
  return (
    <section aria-label="Large recordings" className="space-y-2">
      {listed.map((upload) => {
        const sending = upload.state === 'RECEIVING' ? sendings.get(upload.id) : undefined;
        const { tone, text } = wordsFor(upload, sending);
        const active = sending && sending.phase !== 'paused' && sending.phase !== 'sent';
        const open = upload.state === 'RECEIVING' && sending?.phase !== 'sent';
        // After a problem with the file itself it has to be chosen again.
        const again = open && !active && (!sending || Boolean(sending.problem));
        return (
          <Card key={upload.id}>
            <CardContent className="flex items-start gap-3 p-3">
              <Icon upload={upload} tone={tone} busy={Boolean(active) || upload.state === 'CHECKING' || sending?.phase === 'sent'} />
              <div className="min-w-0 flex-1 space-y-2">
                <p className="truncate text-sm font-medium">{upload.fileName}</p>
                <p className={`text-xs ${TONE[tone]}`}>{text}</p>
                {sending && open && <Progress aria-label={`Progress of ${upload.fileName}`} value={Math.floor((sending.done / upload.sizeBytes) * 100)} />}
                {open && (
                  <div className="flex flex-wrap items-center gap-2">
                    {active && <Button size="sm" variant="outline" onClick={() => pause(upload.id)}>Pause</Button>}
                    {sending?.phase === 'paused' && <Button size="sm" variant="outline" onClick={() => void goOn(upload, sending.file)}>Continue</Button>}
                    {again && <ChooseAgain upload={upload} onFile={(file) => void goOn(upload, file)} />}
                    <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => cancel.mutate(upload.id)}>Cancel upload</Button>
                    {cancel.error && cancel.variables === upload.id && <p role="alert" className="w-full text-xs text-destructive">{cancel.error.message}</p>}
                  </div>
                )}
              </div>
              <span className="text-xs text-muted-foreground">{size(upload.sizeBytes)}</span>
            </CardContent>
          </Card>
        );
      })}
    </section>
  );
}
