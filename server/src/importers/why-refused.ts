/** What a row is that is no record: a total, a page number, a closing remark. An officer sees why it was left out. */

const KINDS: Array<[RegExp, string]> = [
  [/^(?:opening|closing|clg|available|effective)\s*(?:bal(?:ance)?)\b|\b(?:brought|carried)\s+forward\b|^b\/?f\b|^c\/?f\b|^balance\s+(?:b\/?f|c\/?f|as\s+on)/i, 'A line with a balance, not a transaction'],
  [/^(?:grand\s+|sub\s*|page\s+)?total\b|\btotals?\s*[:=]?\s*$|^(?:no\.?|number|count)\s+of\s+|\b(?:dr|cr)\s*count\b|^कुल/i, 'A line with totals, not a record'],
  [/^(?:statement\s+)?summary\b/i, 'The heading of a summary'],
  [/^page\s*(?:no\.?)?\s*[:.]?\s*\d+/i, 'A page number'],
  [/end\s+of\s+(?:the\s+)?(?:statement|report|file)|computer\s+generated|does\s+not\s+require|disclaimer|registered\s+office|^\*+|^note\b|^legend/i, 'A closing remark'],
];

export function lineKind(cells: readonly string[]): string | null {
  for (const cell of cells) {
    const text = cell.trim();
    if (!text) continue;
    const kind = KINDS.find(([words]) => words.test(text));
    if (kind) return kind[1];
  }
  return null;
}
