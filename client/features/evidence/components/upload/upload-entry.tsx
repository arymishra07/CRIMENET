'use client';

import { useState } from 'react';
import { AlertCircle, Check, Copy, Loader2, ShieldAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { SOURCE_LABEL, SOURCE_TYPES, type SourceType, type Uploaded } from '../../api/evidence';
import { BeforeUpload } from '../detail/before-upload';

export interface Entry {
  key: string;
  file: File;
  state: 'sending' | 'accepted' | 'duplicate' | 'waiting' | 'quarantined' | 'failed';
  note?: string;
  uploaded?: Uploaded;
}

const ICONS = {
  sending: <Loader2 aria-hidden className="h-4 w-4 animate-spin" />,
  accepted: <Check aria-hidden className="h-4 w-4 text-verified" />,
  duplicate: <Copy aria-hidden className="h-4 w-4 text-attention" />,
  waiting: <ShieldAlert aria-hidden className="h-4 w-4 text-attention" />,
  quarantined: <ShieldAlert aria-hidden className="h-4 w-4 text-destructive" />,
  failed: <AlertCircle aria-hidden className="h-4 w-4 text-destructive" />,
};

const TONE: Record<Entry['state'], string> = {
  sending: 'text-muted-foreground',
  accepted: 'text-muted-foreground',
  duplicate: 'text-attention',
  waiting: 'text-attention',
  quarantined: 'text-destructive',
  failed: 'text-destructive',
};

/** The server's reading of the file, for the officer to accept or correct. */
function ConfirmType({ suggested, name, onConfirm }: { suggested: SourceType; name: string; onConfirm: (type: SourceType) => Promise<void> }) {
  const [type, setType] = useState<SourceType>(suggested);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function confirm() {
    setBusy(true);
    setProblem(null);
    try {
      await onConfirm(type);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'The type was not saved.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-2 space-y-1 border-l-2 border-attention pl-2 text-xs">
      <p>Looks like {SOURCE_LABEL[suggested].toLowerCase()}, from what is in the file. Nobody has confirmed this.</p>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label={`Type of ${name}`}
          value={type}
          onChange={(e) => setType(e.target.value as SourceType)}
          className="h-8 rounded-md border bg-background px-2"
        >
          {SOURCE_TYPES.map((value) => (
            <option key={value} value={value}>{SOURCE_LABEL[value]}</option>
          ))}
        </select>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => void confirm()}>
          {busy ? 'Saving...' : 'Confirm type'}
        </Button>
      </div>
      {problem && <p role="alert" className="text-destructive">{problem}</p>}
    </div>
  );
}

export function UploadEntry({ entry, onConfirmType }: { entry: Entry; onConfirmType?: (type: SourceType) => Promise<void> }) {
  const { uploaded, state, file } = entry;
  const recorded = uploaded?.sourceType;
  const suggested = uploaded?.suggestedSourceType;
  return (
    <Card>
      <CardContent className="flex items-start gap-3 p-3">
        {ICONS[state]}
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-medium">{file.name}</p>
          <p className={`text-xs ${TONE[state]}`}>{entry.note ?? 'Sending...'}</p>
          {uploaded?.firNote && <p className="text-xs text-attention">{uploaded.firNote}</p>}
          {state !== 'quarantined' && recorded && <p className="text-xs">Recorded as {SOURCE_LABEL[recorded].toLowerCase()}.</p>}
          {state !== 'quarantined' && !recorded && suggested && onConfirmType && (
            <ConfirmType suggested={suggested} name={file.name} onConfirm={onConfirmType} />
          )}
          {uploaded && (
            <div className="mt-3 border-t pt-3">
              <p className="mb-1 text-sm font-medium">Time before upload</p>
              <BeforeUpload fileId={uploaded.evidenceFileId} justSent={!uploaded.locked} />
            </div>
          )}
        </div>
        <span className="text-xs text-muted-foreground">{(file.size / 1024 / 1024).toFixed(2)} MB</span>
      </CardContent>
    </Card>
  );
}
