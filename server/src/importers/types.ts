// Shared types for the profile-based tabular importer system.
import type { Decimal } from 'decimal.js';
import type { TableDetails } from './above-table.js';
import type { CellPlace } from './cell-place.js';
import type { DateOrder } from './normalise-date.js';
import type { SheetInfo } from './table.js';

// ── Column mapping ──────────────────────────────────────────────────────────

export type CdrLogicalField =
  | 'aParty' | 'bParty' | 'callDate' | 'callTime' | 'callDatetime'
  | 'duration' | 'callType' | 'firstCellId' | 'lastCellId' | 'lac'
  | 'imei' | 'imsi' | 'roamingCircle' | 'direction' | 'timeZone' | 'serviceType'
  | 'firstCellPlace' | 'lastCellPlace' | 'firstCellLat' | 'firstCellLng' | 'firstCellAddress' | 'lastCellAddress';

export type BankLogicalField =
  | 'date' | 'time' | 'narration' | 'referenceNo' | 'withdrawal' | 'deposit' | 'amount'
  | 'balance' | 'drCr' | 'mode' | 'counterpartyName' | 'counterpartyAccount'
  | 'counterpartyIfsc';

export type ColumnMapping = Partial<Record<CdrLogicalField | BankLogicalField, string>>;

// ── Import Profile ──────────────────────────────────────────────────────────

export interface ImportProfileDef {
  id: string;
  name: string;
  fileType: 'CDR' | 'BANK_STATEMENT';
  /** Heading, in lower case and without signs, to what it means. */
  headerMap: Record<string, string>;
  dateFormat: string;           // e.g. "dd/MM/yyyy"; only its first letter counts: M is month first
}

// ── Header match result ─────────────────────────────────────────────────────

export interface ProfileMatchResult {
  matched: boolean;
  profile: ImportProfileDef | null;
  score: number;                // 1 when enough columns are known to read rows, else 0
  needsMapping: boolean;
  suggestedMapping: ColumnMapping; // best guess even when needsMapping=true
  detectedHeaders: string[];
}

// ── Normalised rows ─────────────────────────────────────────────────────────

export interface NormalisedCdrRow {
  aParty: string;               // E.164 calling number
  bParty: string;               // E.164 called number
  targetMsisdn: string;         // E.164 of CDR subject (MO=aParty, MT=bParty)
  direction: 'MO' | 'MT' | 'UNKNOWN';
  callType: 'VOICE_MO' | 'VOICE_MT' | 'SMS_MO' | 'SMS_MT' | 'DATA' | 'OTHER';
  occurredAtUtc: Date;
  occurredAtLocal: string;      // raw source string, stored for audit
  durationSeconds: number | null;
  imei: string | null;
  imsi: string | null;
  firstCellId: string | null;
  lastCellId: string | null;
  lac: string | null;
  roamingCircle: string | null;
  /** The towers of this row whose place the list names. */
  towers?: CellPlace[];
  rawRowHash: string;
  /** Line of a text file or row of a sheet, as a spreadsheet numbers it. */
  sourceRow?: number;
  /** Page of a PDF the row was taken from. */
  sourcePage?: number;
  warnings: string[];
}

export interface NormalisedTxRow {
  direction: 'CREDIT' | 'DEBIT';
  amount: Decimal;
  occurredAtUtc: Date;
  occurredAtLocal: string;
  balanceAfter: Decimal | null;
  narration: string | null;
  referenceNo: string | null;
  mode: 'UPI' | 'IMPS' | 'NEFT' | 'RTGS' | 'ATM' | 'CHEQUE' | 'CARD' | 'OTHER';
  counterpartyRaw: string | null;
  counterpartyAccount: string | null;
  counterpartyIfsc: string | null;
  rawRowHash: string;
  /** Line of a text file or row of a sheet, as a spreadsheet numbers it. */
  sourceRow?: number;
  /** Page of a PDF the row was taken from. */
  sourcePage?: number;
  warnings: string[];
}

// ── Preview / commit results ────────────────────────────────────────────────

export interface RowError {
  /** As a spreadsheet numbers it, so that the officer finds the row in the file. */
  rowNumber: number;
  /** Page of a PDF. */
  page?: number;
  /** Set when the file has more than one sheet. */
  sheet?: string;
  raw: Record<string, string>;
  errors: string[];
  warnings: string[];
}

export interface ImportStats {
  /** Rows below the heading that were looked at. */
  totalRows: number;
  validRows: number;
  errorRows: number;
  warningRows: number;
  dateAmbiguous: boolean;
  previewRows: NormalisedCdrRow[] | NormalisedTxRow[];
  /** The first of them. */
  errors: RowError[];
  /** How often each reason came up, the most frequent first. */
  reasons: Array<{ reason: string; rows: number }>;
  warnings: Array<{ warning: string; rows: number }>;
  detectedProfile: string | null;
}

/** What the officer sees of the table before anything is imported. */
export interface TableView {
  sheets: SheetInfo[];
  /** Place in the list, from 0. */
  sheet: number;
  /** Null: no row looks like a heading. 0: the table has none. */
  headingRow: number | null;
  headingPage?: number;
  /** Rows with something in them above the heading. They are not imported. */
  rowsAbove: number;
  above: string[];
  details: TableDetails;
  /** The first rows as they stand in the file, to choose the heading from. */
  firstRows: Array<{ row: number; page?: number; cells: string[] }>;
  notes: string[];
  /** False when the table is long and only its first part was looked at. */
  complete: boolean;
}

export interface ColumnView {
  /** What a mapping names it by. */
  key: string;
  label: string;
  /** The first values, so that a column without a telling heading can be known. */
  samples: string[];
}

export interface DatesView {
  order: DateOrder;
  /** Set when the column could be month first. The officer has to say before anything is imported. */
  question: 'MONTH_FIRST' | 'MIXED' | null;
  example: string | null;
  swapped: boolean;
}

/** Whether the first number of a call table is always the caller, or the phone the list belongs to. */
export type FirstNumber = 'CALLER' | 'SUBSCRIBER';

export interface ImportPreviewResult {
  evidenceFileId: string;
  fileType: 'CDR' | 'BANK_STATEMENT';
  profileMatch: ProfileMatchResult;
  table: TableView;
  columns: ColumnView[];
  dates: DatesView;
  firstNumber?: FirstNumber;
  stats: ImportStats;
}

/** One sheet that was taken in. */
export interface ImportedPart {
  sheet: string;
  headingRow: number;
  rowsAbove: number;
  inserted: number;
  skipped: number;
  refusedRows: number;
  /** Left out by imports of older versions. */
  reasons?: Array<{ reason: string; rows: number }>;
}

/** Also what is kept with the file, so that the officer finds later what was taken in and what was not. */
export interface ImportCommitResult {
  evidenceFileId: string;
  inserted: number;
  skipped: number;
  /** The first refused rows of every sheet taken in so far. Kept by older imports as well, which have no other number of them. */
  errorRows: RowError[];
  /** All rows this import refused. */
  refusedRows: number;
  reasons: Array<{ reason: string; rows: number }>;
  /** Every sheet taken in so far, this one last. */
  parts: ImportedPart[];
  /** Sheets with rows in them that nobody has imported. */
  otherSheets: string[];
  profileUsed: string | null;
  /** Set when the officer said whose numbers stand in the table without a country code. */
  country?: string;
  /** Set when the rows were taken in without an officer. */
  byItself?: boolean;
}
