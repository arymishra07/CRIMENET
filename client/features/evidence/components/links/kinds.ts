import type { LinkKind } from '../../api/source-links';

/** Read between the names of the two files. */
export const KINDS: Record<LinkKind, string> = {
  DUPLICATE_OF: 'is a copy of',
  DERIVED_FROM: 'was taken from',
  SUPPORTS: 'supports',
  CONTRADICTS: 'contradicts',
  CITES: 'cites',
};
