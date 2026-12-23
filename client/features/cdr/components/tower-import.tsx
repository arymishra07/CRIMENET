'use client';

import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Loader2, Upload } from 'lucide-react';
import { Meaning } from '@/components/records/answer';
import { Button } from '@/components/ui/button';
import { useCan } from '@/lib/hooks/use-can';
import { some } from '@/lib/ist';
import { useTowerImport } from '../api/use-cdr';
import { piecesOf } from '../lib/tower-file';

/** The operator's list of towers, which gives a cell id its address. All cases share it. */
export function TowerImport({ caseId }: { caseId: string }) {
  const mayWrite = useCan('cdr', 'write', caseId);
  const cache = useQueryClient();
  const bringIn = useTowerImport(caseId);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState('');

  if (!mayWrite) return <p className="text-sm text-muted-foreground">Only the station head, the supervisor and the inspector of this case may add a tower list. Ask one of them.</p>;

  const send = async () => {
    if (!file) return;
    setProblem('');
    // An Excel workbook read as text would only give "not a table".
    if (/\.xlsx?$/i.test(file.name)) return setProblem('This is an Excel workbook. Open it, save the sheet as CSV and choose that file.');
    try {
      await bringIn.mutateAsync(piecesOf(await file.text()));
      await cache.invalidateQueries({ queryKey: ['cdr', caseId] });
    } catch {
      // The mutation keeps the error; it is shown below.
    }
  };
  const done = bringIn.data;

  return (
    <div className="max-w-2xl space-y-4">
      <Meaning>
        A call record names a tower only by a number. The operator&apos;s tower list gives it an address and a place. Save it as CSV with the columns cell id, LAC, latitude, longitude and address; all cases share this list.
      </Meaning>
      <div className="flex flex-wrap items-center gap-3">
        <input type="file" accept=".csv,text/csv,.txt" aria-label="Tower list as CSV" className="text-sm file:mr-3 file:h-8 file:rounded-lg file:border file:bg-transparent file:px-3 file:text-sm file:font-medium"
          onChange={(event) => { setFile(event.target.files?.[0] ?? null); setProblem(''); bringIn.reset(); }} />
        <Button disabled={!file || bringIn.isPending} onClick={() => void send()}>
          {bringIn.isPending ? <Loader2 className="animate-spin" /> : <Upload />} Add the towers
        </Button>
      </div>
      {(problem || bringIn.error) && <p role="alert" className="text-sm text-destructive">{problem || bringIn.error?.message}</p>}
      {done && (
        <div role="status" className="space-y-1 rounded-lg border bg-card p-3 text-sm">
          <p className="font-medium">{some(done.upserted, 'tower')} added or brought up to date.</p>
          {done.kept > 0 && <p>{some(done.kept, 'tower was', 'towers were')} on the list already and stayed as {done.kept === 1 ? 'it was' : 'they were'}. Only the station head or the supervisor may change a tower, since that moves the calls of every case.</p>}
          {done.invalid > 0 && <p>{some(done.invalid, 'row was', 'rows were')} left out: no cell id, no LAC, or a place that is not on the map.</p>}
        </div>
      )}
    </div>
  );
}
