/** Whether the balances of a statement follow from its amounts. When most do not, a column was probably taken for another one. */
import type { NormalisedTxRow } from './types.js';

type Entry = Pick<NormalisedTxRow, 'amount' | 'direction' | 'balanceAfter'>;
/** Fewer rows tell nothing. */
const LEAST = 5;

const moved = ({ amount, direction }: Entry) => (direction === 'CREDIT' ? amount : amount.negated());

export class BalanceCheck {
  private last: Entry | null = null;
  private pairs = 0;
  private oldestFirst = 0;
  private newestFirst = 0;

  add(row: Entry): void {
    const { last } = this;
    this.last = row.balanceAfter ? row : null;
    if (!last?.balanceAfter || !row.balanceAfter) return;
    this.pairs++;
    if (last.balanceAfter.plus(moved(row)).equals(row.balanceAfter)) this.oldestFirst++;
    if (row.balanceAfter.plus(moved(last)).equals(last.balanceAfter)) this.newestFirst++;
  }

  /** Rows left out in between break the chain here and there, so only a whole table that does not add up is doubted. */
  get doubt(): string | null {
    const isOff = this.pairs >= LEAST && Math.max(this.oldestFirst, this.newestFirst) < this.pairs / 2;
    return isOff ? 'The balances do not follow from the amounts in most rows. Check which columns are money out, money in and balance' : null;
  }
}
