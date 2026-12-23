/**
 * What has to be known of whole columns before a single row is read with them: the order of day and month, whether a
 * minus tells money out, and whether the first number of a call list is always the phone it belongs to.
 */
import { applyMapping } from './header.js';
import { cleanCell } from './cell-values.js';
import { sideIn } from './cdr.importer.js';
import type { DateOrder } from './normalise-date.js';
import { parseIndianAmount } from './normalise-amount.js';
import { DateColumn, type ColumnDates } from './read-when.js';
import { ORIGIN, type RawRecord } from './records.js';
import type { ColumnMapping, FirstNumber, ImportProfileDef } from './types.js';

export interface ColumnFacts {
  dates: ColumnDates;
  hasMinus: boolean;
  firstNumber: FirstNumber;
}

export interface Said { dateOrder?: DateOrder; firstNumber?: FirstNumber }

/** A heading that names the caller leaves no doubt. "A Party" does: operators put the phone of the list there in every row. */
const NAMES_THE_CALLER = /^(?:call(?:ing|er)|from|orig|source|src)/;
const NAMES_THE_PHONE = /^(?:target|subscriber|served|msisdn|mobile)/;

export async function lookThrough(rows: AsyncIterable<RawRecord>, mapping: ColumnMapping, profile: ImportProfileDef | null, said: Said): Promise<ColumnFacts> {
  const dates = new DateColumn();
  const first = new Set<string>();
  const sides = new Set<string>();
  let hasMinus = false;
  for await (const row of rows) {
    if (row[ORIGIN]?.problem) continue;
    const values = applyMapping(row, mapping);
    dates.add(cleanCell(values['date'] || values['callDatetime'] || values['callDate']));
    if (mapping.amount && !hasMinus) hasMinus = parseIndianAmount(cleanCell(values['amount']))?.isNegative() ?? false;
    if (mapping.aParty) {
      const number = cleanCell(values['aParty']).replace(/\D/g, '').slice(-10);
      if (number && first.size < 2) first.add(number);
      sides.add(sideIn(values));
    }
  }
  const heading = mapping.aParty ?? '';
  const isOwnPhone = NAMES_THE_PHONE.test(heading) || (!NAMES_THE_CALLER.test(heading) && first.size === 1 && sides.has('MO') && sides.has('MT'));
  const chosen = said.dateOrder ?? (profile?.dateFormat.startsWith('M') ? 'MDY' : undefined);
  return { dates: dates.dates(chosen), hasMinus, firstNumber: said.firstNumber ?? (isOwnPhone ? 'SUBSCRIBER' : 'CALLER') };
}
