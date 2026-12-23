import type { AmountCheck, AmountPlace } from '../../api/amount-checks';
import type { Contest } from '../../api/second-officer';
import type { EvidenceItem } from '../vault/vault-grid';

export const OUTCOME = {
  SUPPORTED: { name: 'Supported', badge: 'default' },
  CONTRADICTED: { name: 'Contradicted', badge: 'destructive' },
  INCONCLUSIVE: { name: 'Inconclusive', badge: 'secondary' },
  UNVERIFIED: { name: 'Unverified', badge: 'secondary' },
  NOT_APPLICABLE: { name: 'Not applicable', badge: 'outline' },
} as const;
export const SAYS: Record<Contest['says'], string> = { SUPPORTED: 'The values agree', CONTRADICTED: 'The values do not agree', INCONCLUSIVE: 'It cannot be said from these papers' };

export interface Place { id: string; page: number | null }
/** What every part of a result needs. */
export interface Show { caseId: string; files: EvidenceItem[]; papers: EvidenceItem[]; /** The officer who looks at the page. */ officerId: string | undefined; nameOf: (id: string) => string; onOpen: (place: Place) => void }

export function titleOf({ scope }: Pick<AmountCheck, 'scope'>): string {
  if (scope.checked === 'closing_balance') return `Closing balance of account ${scope.account ?? '(number not known)'}`;
  return [`Total of invoice ${scope.invoiceId ?? '(number not known)'}`, `revision ${scope.revision ?? 'not known'}`, ...(scope.issuer ? [scope.issuer] : [])].join(', ');
}

export const placeOf = (locator: AmountPlace | null) => (locator?.kind === 'page' ? `, page ${locator.page}` : locator?.kind === 'row' ? `, row ${locator.row}` : '');
