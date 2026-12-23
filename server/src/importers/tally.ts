/** Counts what happened to the rows of an import without keeping them: a table can have a million. */
import type { RowResult } from './bank.importer.js';
import type { RowError } from './types.js';

/** The reason without the value of the row, which can be personal data. */
export const plainReason = (why: string) => why.split(/:| \(/)[0]!;

export class Tally {
  rows = 0;
  refused = 0;
  withWarnings = 0;
  readonly errors: RowError[] = [];
  private readonly why = new Map<string, number>();
  private readonly doubts = new Map<string, number>();

  constructor(private readonly kept: number, private readonly sheet?: string) {}

  /** The row, or null when it was refused. */
  take<Row extends { warnings: string[] }>(result: RowResult<Row>): Row | null {
    this.rows++;
    if (!('error' in result)) {
      if (result.row.warnings.length > 0) this.withWarnings++;
      for (const warning of new Set(result.row.warnings.map(plainReason))) this.doubts.set(warning, (this.doubts.get(warning) ?? 0) + 1);
      return result.row;
    }
    this.refused++;
    const reason = plainReason(result.error);
    this.why.set(reason, (this.why.get(reason) ?? 0) + 1);
    if (this.errors.length < this.kept) {
      const { rowNumber, page, rawRow } = result;
      this.errors.push({ rowNumber, ...(page && { page }), ...(this.sheet && { sheet: this.sheet }), raw: rawRow, errors: [result.error], warnings: [] });
    }
    return null;
  }

  private static listed = (counts: Map<string, number>) => [...counts].sort((a, b) => b[1] - a[1]);
  get reasons() { return Tally.listed(this.why).map(([reason, rows]) => ({ reason, rows })); }
  get warnings() { return Tally.listed(this.doubts).map(([warning, rows]) => ({ warning, rows })); }
}
