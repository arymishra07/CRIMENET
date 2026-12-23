/** A table as it lies in a file, before anybody knows which row is the heading. */

export interface TableRow {
  /** Line of a text file or row of a sheet, as a spreadsheet numbers it. */
  row: number;
  cells: string[];
  /** Page of a PDF the row was taken from. */
  page?: number;
  /** Why this row cannot be read as part of the table. Its cells are only shown. */
  problem?: string;
}

export interface SheetInfo {
  /** Empty for a file that is one table. */
  name: string;
  hidden: boolean;
  /** Rows with something in them. Null: not counted yet, because the file is long. */
  rows: number | null;
}

export type TableKind = 'text' | 'xlsx' | 'xls' | 'ods' | 'html' | 'xml' | 'pdf';

export interface OpenedTable {
  kind: TableKind;
  sheets: SheetInfo[];
  /** Said to the officer as it is. */
  notes: string[];
  /** Rows with something in them, in their order. Each call begins at the top. */
  read(sheet: number): AsyncIterable<TableRow>;
}

/** Rows that are worked on before other requests get their turn. */
const AT_ONCE = 500;
export const letOthersIn = () => new Promise<void>((resolve) => void setImmediate(resolve));

/** Hands the rows on and lets other requests in between: a long table must not stop the server. */
export async function* inTurns<Row>(rows: Iterable<Row> | AsyncIterable<Row>, atOnce = AT_ONCE): AsyncGenerator<Row> {
  let done = 0;
  for await (const row of rows) {
    yield row;
    if (++done % atOnce === 0) await letOthersIn();
  }
}

export async function firstRows(table: OpenedTable, sheet: number, most: number): Promise<{ rows: TableRow[]; more: boolean }> {
  const rows: TableRow[] = [];
  for await (const row of table.read(sheet)) {
    if (rows.length === most) return { rows, more: true };
    rows.push(row);
  }
  return { rows, more: false };
}

export const isFilled = (cells: readonly string[]) => cells.some((cell) => cell.trim() !== '');
