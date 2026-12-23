/** What each rule needs to hold before it says anything, in words, and the reasons that show that it does not. */
import { NAMES } from './finding-help.js';
import { INVOICE_TOTAL_RULE } from './invoice-total.rule.js';
import { STATEMENT_BALANCE_RULE } from './statement-balance.rule.js';

export interface Requirement { id: string; name: string }
type Rule = Requirement & { broken: RegExp };

const REQUIREMENTS: Record<string, Rule[]> = {
  [INVOICE_TOTAL_RULE.id]: [
    { id: 'meaning', name: 'Both sums mean the total of the invoice', broken: /^(OTHER_MEANING|NOT_AN_INVOICE|KIND_)/ },
    { id: 'invoiceId', name: `Same ${NAMES.invoiceId.toLowerCase()}`, broken: /^INVOICE_NUMBER_/ },
    { id: 'revision', name: `Same ${NAMES.revision.toLowerCase()}`, broken: /^REVISION_/ },
    { id: 'issuer', name: `Same ${NAMES.issuer.toLowerCase()}`, broken: /^ISSUER_/ },
    { id: 'invoiceDate', name: 'No different invoice dates', broken: /^INVOICE_DATE_/ },
    { id: 'currency', name: 'Same currency', broken: /^CURRENCY_/ },
    { id: 'taxScope', name: 'Tax is included in both or in neither', broken: /^TAX_SCOPE_/ },
    { id: 'rounding', name: 'Same rounding', broken: /^ROUNDING_/ },
    { id: 'pages', name: 'All pages are there and could be read', broken: /^PAGE/ },
  ],
  [STATEMENT_BALANCE_RULE.id]: [
    { id: 'account', name: 'Same account', broken: /^ACCOUNT_/ },
    { id: 'currency', name: 'Same currency', broken: /^CURRENCY_/ },
    { id: 'period', name: 'One period without gaps', broken: /^(PERIOD_|ENTRY_OUTSIDE|OVERLAP_|STATEMENTS_DO_NOT)/ },
    { id: 'balances', name: 'Opening and closing balance are known', broken: /^(OPENING|CLOSING)_/ },
    { id: 'entries', name: 'All entries are there and could be read', broken: /^(ENTRY_COUNT|COMPLETENESS|ROWS_|NO_TABLE)/ },
  ],
};

/** Null: no officer can contest a result of this rule here. */
export const requirementsOf = (ruleId: string): Requirement[] => (REQUIREMENTS[ruleId] ?? []).map(({ id, name }) => ({ id, name }));

/** The requirements beside what the rule found this time. */
export function checkRequirements<R extends { code: string }>(ruleId: string, reasons: R[]): Array<Requirement & { broken: R[] }> {
  return (REQUIREMENTS[ruleId] ?? []).map(({ id, name, broken }) => ({ id, name, broken: reasons.filter(({ code }) => broken.test(code)) }));
}
