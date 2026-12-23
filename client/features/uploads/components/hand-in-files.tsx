'use client';

import { useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { PageFrame } from '@/components/app-shell/page-frame';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { ErrorState, LoadingState, Note } from '@/features/cases/components/states';
import { formatIST } from '@/features/cases/lib/format';
import { takeLargeRecording } from '@/features/evidence/api/recording-upload';
import { FirQuestion, isAskedAbout, type WaitingFile } from '@/features/evidence/components/upload/fir-question';
import { RecordingUploads } from '@/features/evidence/components/upload/recording-uploads';
import { useHandIn, useReceipts, useUploadCases, type UploadReceipt } from '../api/uploads';

const SCAN: Record<UploadReceipt['scanState'], string> = {
  PENDING_SCAN: 'Waits for the virus scan',
  CLEAN: 'Scanned, nothing found',
  QUARANTINED: 'The virus scan found something. Tell the officer of the case.',
  SCAN_UNAVAILABLE: 'Received. The virus scan is still to come.',
  ERROR: 'Received. The virus scan failed and is still to come.',
  TOO_LARGE_FOR_SCANNER: 'Received. It is too large for the virus scan, so nobody can download it.',
};
const size = (bytes: number) => (bytes < 1024 ? `${bytes} bytes` : bytes < 1024 ** 2 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1024 ** 2).toFixed(1)} MB`);

function Receipts() {
  const receipts = useReceipts();
  if (receipts.isPending) return <LoadingState label="Loading your receipts..." />;
  if (receipts.isError) return <ErrorState title="Your receipts could not be loaded" message={receipts.error.message} onRetry={() => void receipts.refetch()} />;
  if (receipts.data.length === 0) return <Note>You have handed in no file yet.</Note>;
  return (
    <ul className="divide-y border-y text-sm">
      {receipts.data.map((one, index) => (
        <li key={`${one.receivedAt}-${index}`} className="space-y-0.5 py-3">
          <p className="break-all font-medium">{one.fileName}</p>
          <p>Case {one.caseNumber}, {formatIST(one.receivedAt)}, {size(one.sizeBytes)}</p>
          <p>{SCAN[one.scanState]}</p>
          <p className="break-all font-mono text-xs text-muted-foreground">SHA-256 {one.sha256}</p>
        </li>
      ))}
    </ul>
  );
}

/** The one page of an account that hands files in and opens nothing. */
export function HandInFiles() {
  const field = useId();
  const cases = useUploadCases();
  const handIn = useHandIn();
  const queryClient = useQueryClient();
  const [picked, setPicked] = useState('');
  const [waiting, setWaiting] = useState<WaitingFile[]>([]);
  const [sending, setSending] = useState<File[]>([]);
  const [failed, setFailed] = useState<Array<{ name: string; why: string }>>([]);
  const [received, setReceived] = useState(0);
  const caseId = cases.data?.length === 1 ? cases.data[0]!.id : picked;

  /** Papers wait for one answer, whether they are an FIR. Everything else goes at once. */
  function take(files: File[]) {
    setFailed([]);
    setReceived(0);
    const all = files.map((file) => ({ key: `${file.name}-${file.size}-${Math.random()}`, file }));
    setWaiting((list) => [...list, ...all.filter(({ file }) => isAskedAbout(file, ''))]);
    void send(all.filter(({ file }) => !isAskedAbout(file, '')));
  }

  async function send(files: WaitingFile[]) {
    for (const { file, firAnswer } of files) {
      setSending((list) => [...list, file]);
      try {
        // It has a card of its own, with progress, pause and cancel, and its receipt comes after a check.
        if (await takeLargeRecording(queryClient, caseId, file)) continue;
        await handIn.mutateAsync({ caseId, file, firAnswer });
        setReceived((count) => count + 1);
      } catch (error) {
        setFailed((list) => [...list, { name: file.name, why: error instanceof Error ? error.message : 'It was not received.' }]);
      } finally {
        setSending((list) => list.filter((one) => one !== file));
      }
    }
  }

  return (
    <PageFrame title="Hand in files" description="Choose the case number, then the files. You get a receipt for each. The files cannot be opened from here." icon={Upload}>
      {cases.isPending ? <LoadingState label="Loading your cases..." /> : cases.isError ? (
        <ErrorState title="Your cases could not be loaded" message={cases.error.message} onRetry={() => void cases.refetch()} />
      ) : cases.data.length === 0 ? (
        <p className="text-sm">You are assigned to no case. Ask the officer of the case to add you to it.</p>
      ) : (
        <div className="space-y-4 text-sm">
          <label className="block space-y-1 font-medium">
            Case number
            <NativeSelect value={caseId} onChange={(event) => setPicked(event.target.value)}>
              {cases.data.length > 1 && <NativeSelectOption value="">Choose a case...</NativeSelectOption>}
              {cases.data.map((one) => <NativeSelectOption key={one.id} value={one.id}>{one.caseNumber}</NativeSelectOption>)}
            </NativeSelect>
          </label>
          <div className="space-y-1">
            <label htmlFor={field} className="block font-medium">Files</label>
            <input
              id={field}
              type="file"
              multiple
              disabled={!caseId || sending.length > 0}
              onChange={(event) => {
                take(Array.from(event.target.files ?? []));
                event.target.value = '';
              }}
            />
          </div>
          <FirQuestion files={waiting} sourceType="" onChange={setWaiting} onSend={() => { setWaiting([]); void send(waiting); }} />
          {sending.length > 0 && <p role="status">Sending {sending.map(({ name }) => name).join(', ')}...</p>}
          {sending.length === 0 && received > 0 && <p role="status" className="text-verified">{received === 1 ? 'One file was received.' : `${received} files were received.`}</p>}
          {failed.map(({ name, why }) => <p key={name} role="alert" className="text-destructive">{name}: {why}</p>)}
          <RecordingUploads caseId={caseId} />
        </div>
      )}
      <section aria-label="Your receipts" className="space-y-2">
        <h2 className="text-lg font-semibold">Your receipts</h2>
        <Receipts />
      </section>
    </PageFrame>
  );
}
