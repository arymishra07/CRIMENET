'use client';

export interface FindingSource {
  id: string;
  fileName: string;
}

/** One thing software said about the box or line, with what it was worked out from. */
export interface Finding {
  key: string;
  heading: string;
  method: string;
  scores: Array<[label: string, value: string]>;
  explanation: string;
  sources: FindingSource[];
  /** Said about the files above: which lines or records they belong to. */
  basis: string;
}

export function ExplainabilityPanel<T extends FindingSource>({
  findings,
  onOpenFile,
}: {
  findings: Array<Omit<Finding, 'sources'> & { sources: T[] }>;
  onOpenFile: (file: T) => void;
}) {
  if (findings.length === 0) return null;

  return (
    <section aria-label="Why is this flagged?" className="space-y-3 rounded-lg border border-dashed border-attention p-3">
      <h3 className="text-sm font-semibold">Why is this flagged?</h3>
      {findings.map((finding) => (
        <div key={finding.key} className="space-y-1 text-sm">
          <h4 className="font-medium">{finding.heading}</h4>
          <p className="text-muted-foreground">{finding.explanation}</p>
          <dl className="text-xs">
            {[['Method', finding.method], ...finding.scores].map(([label, value]) => (
              <div key={label} className="flex justify-between gap-3">
                <dt className="shrink-0 text-muted-foreground">{label}</dt>
                <dd className="min-w-0 break-words text-right tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs font-medium">Source records</p>
          {finding.sources.length === 0 ? (
            <p className="text-xs text-muted-foreground">No file is recorded for {finding.basis}.</p>
          ) : (
            <>
              <p className="text-xs text-muted-foreground">Files behind {finding.basis}.</p>
              {finding.sources.map((file) => (
                <button
                  key={file.id}
                  type="button"
                  className="block text-left text-xs break-all text-primary underline"
                  onClick={() => onOpenFile(file)}
                >
                  {file.fileName}
                </button>
              ))}
            </>
          )}
        </div>
      ))}
    </section>
  );
}
