import type { paths } from '@/lib/api/generated-types';

/** What the server says a file is in its case. Nothing here works that out again. */
export type WhatFile = paths['/api/evidence/cases/{caseId}']['get']['responses'][200]['content']['application/json']['data']['items'][number]['what'];

interface Judged { what?: WhatFile }

/** The server refuses the others with a reason, so this only keeps them out of a list to choose from. */
export const mayProve = ({ what }: Judged): boolean => what?.mayProve ?? true;
/** Something may speak for or against evidence, and for or against what the complaint says. */
export const mayBeSpokenOf = (file: Judged): boolean => mayProve(file) || file.what?.kind === 'FIR';
export const nameInList = ({ title, what }: Judged & { title: string }): string =>
  what?.kind === 'FIR' ? `${title} (FIR: what the complaint says)` : what?.kind === 'FIR_SUSPECTED' ? `${title} (looks like an FIR)` : title;
