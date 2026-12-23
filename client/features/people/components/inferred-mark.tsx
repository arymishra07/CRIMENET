import { IDENTITY_SOURCES, isInferred } from '../lib/identity';

/** Nothing for a confirmed or hand-entered name; a dashed marigold note for an inferred one. */
export function InferredMark({ source }: { source: string | null | undefined }) {
  if (!isInferred(source)) return null;
  return (
    <span className="inline-block rounded border border-dashed border-attention px-2 py-0.5 text-xs font-medium text-attention">
      {IDENTITY_SOURCES.FIR_INFERRED}
    </span>
  );
}
