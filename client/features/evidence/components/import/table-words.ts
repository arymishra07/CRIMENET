import type { ImportPreview, ImportedPart, TableView } from '../../api/import';

const number = new Intl.NumberFormat('en-IN');
export const count = (many: number, one: string) => `${number.format(many)} ${many === 1 ? one : `${one}s`}`;

/** The rows of a PDF are counted over all its pages, so the page is said beside them. */
export const rowPlace = ({ row, page }: { row: number; page?: number }) => (page ? `Row ${row}, on page ${page}` : `Row ${row}`);

const above = (rows: number) => (rows === 0 ? 'Nothing stands above it.' : `${count(rows, 'row')} above it left out.`);

/** "Heading found in row 14. 13 rows above it left out." */
export function headingWords({ headingRow, headingPage, rowsAbove }: TableView): string {
  if (headingRow === null) return 'No row looks like the headings of a table. Choose the row that holds them.';
  if (headingRow === 0) return 'The table is read without headings.';
  return `Heading found in ${headingPage ? `row ${headingRow}, on page ${headingPage}` : `row ${headingRow}`}. ${above(rowsAbove)}`;
}

/** "212 of 215 rows can be taken; 3 cannot, here is why:" */
export function rowsWords({ stats, table }: ImportPreview): string {
  const { totalRows, validRows, errorRows } = stats;
  const taken = `${number.format(validRows)} of ${count(totalRows, 'row')} can be taken`;
  const result = errorRows === 0 ? `${taken}.` : `${taken}; ${number.format(errorRows)} cannot, here is why:`;
  return table.complete ? result : `The table is long, so only its first ${number.format(totalRows)} rows were looked at. ${result}`;
}

/** "Imported 212 rows. 3 rows were left out, here is why:" */
export function partWords({ sheet, headingRow, rowsAbove, inserted, skipped, refusedRows }: ImportedPart, isOnly: boolean): string {
  const were = (many: number) => (many === 1 ? 'was' : 'were');
  return [
    `Imported ${count(inserted, 'row')}${sheet && !isOnly ? ` from sheet ${sheet}` : ''}.`,
    headingRow > 0 && `The heading stands in row ${headingRow}${rowsAbove > 0 ? `; ${count(rowsAbove, 'row')} above it ${were(rowsAbove)} left out` : ''}.`,
    skipped > 0 && `${count(skipped, 'row')} ${were(skipped)} already on record.`,
    refusedRows > 0 && `${count(refusedRows, 'row')}${headingRow > 0 ? ' below it' : ''} ${were(refusedRows)} left out, here is why:`,
  ].filter(Boolean).join(' ');
}
