import type { ExportPreview } from '@/features/cases/api/export-case';

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What a package holds and what stays out of it. The server says so with the code that builds the package. */
export function PreviewList({ preview: { files, comparisons, hiddenNames } }: { preview: ExportPreview }) {
  const [copied, out] = [files.filter((file) => file.path), files.filter((file) => !file.path)];
  return (
    <div className="space-y-3 text-sm">
      <p role="status">
        {count(copied.length, 'redacted copy goes', 'redacted copies go')} in, {count(out.length, 'file stays', 'files stay')} out.
        {' '}{count(comparisons.count, 'comparison', 'comparisons')} of this case and {count(comparisons.failedChecks, 'failed check', 'failed checks')} are listed.
        {comparisons.leftOut > 0 && ` ${count(comparisons.leftOut, 'comparison stays', 'comparisons stay')} out.`}
      </p>
      <p>
        <strong className="font-semibold">{count(hiddenNames, 'name is', 'names are')} hidden</strong>
        {hiddenNames === 0 ? ': nobody in this case is marked as protected.' : ' in every copy, in the lists and in the report.'}
      </p>
      {copied.length > 0 && (
        <ul aria-label="Goes in" className="max-h-56 space-y-2 overflow-y-auto">
          {copied.map(({ id, name, fir, pagesLeftOut, notCarriedOver, start }) => (
            <li key={id} className="rounded-md border p-2">
              <p className="break-all font-medium">{name}</p>
              {fir && <p>{fir}</p>}
              {pagesLeftOut.length > 0 && <p>Left out: {pagesLeftOut.map(({ page, reason }) => `page ${page} (${reason})`).join('; ')}</p>}
              {notCarriedOver.length > 0 && <p className="text-xs text-muted-foreground">Not carried over: {notCarriedOver.join('; ')}</p>}
              {start && (
                <details>
                  <summary className="cursor-pointer text-xs">How the copy begins</summary>
                  <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-xs">{start}</pre>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}
      {out.length > 0 && (
        <ul aria-label="Stays out" className="max-h-40 list-disc space-y-1 overflow-y-auto pl-5">
          {out.map(({ id, name, fir, leftOut }) => <li key={id}><span className="break-all font-medium">{name}</span>{fir && `, ${fir}`}: {leftOut}</li>)}
        </ul>
      )}
    </div>
  );
}
