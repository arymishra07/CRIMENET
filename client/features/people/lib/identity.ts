/** How a person is named on screen when the record alone does not settle it. */

/** A person with no name is still one person; the short id keeps two of them apart. */
export const unidentified = (id: string) => `Unidentified person #${id.slice(-6)}`;

/** The name was read out of a FIR by software and nobody has confirmed it. */
export const isInferred = (source: string | null | undefined) => source === 'FIR_INFERRED';

export const IDENTITY_SOURCES: Record<string, string> = {
  CONFIRMED: 'Confirmed by an officer',
  FIR_INFERRED: 'Inferred from a FIR, not confirmed',
  MANUAL: 'Named by hand',
};
