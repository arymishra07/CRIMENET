import type { ImportType } from '../../api/import';

export interface FieldChoice {
  key: string;
  label: string;
}

/** The columns the server can read, per file type. */
export const IMPORT_FIELDS: Record<ImportType, FieldChoice[]> = {
  CDR: [
    { key: 'aParty', label: 'Calling number' },
    { key: 'bParty', label: 'Called number' },
    { key: 'callDatetime', label: 'Date and time' },
    { key: 'callDate', label: 'Date only' },
    { key: 'callTime', label: 'Time only' },
    { key: 'timeZone', label: 'Time zone' },
    { key: 'duration', label: 'Duration' },
    { key: 'callType', label: 'Call type' },
    { key: 'serviceType', label: 'Service type' },
    { key: 'direction', label: 'Direction' },
    { key: 'firstCellId', label: 'First cell ID' },
    { key: 'lastCellId', label: 'Last cell ID' },
    { key: 'lac', label: 'Location area code' },
    { key: 'imei', label: 'IMEI' },
    { key: 'imsi', label: 'IMSI' },
    { key: 'roamingCircle', label: 'Roaming circle' },
    { key: 'firstCellPlace', label: 'Place of the first cell (latitude and longitude)' },
    { key: 'lastCellPlace', label: 'Place of the last cell (latitude and longitude)' },
    { key: 'firstCellLat', label: 'Latitude of the first cell' },
    { key: 'firstCellLng', label: 'Longitude of the first cell' },
    { key: 'firstCellAddress', label: 'Address of the first cell' },
    { key: 'lastCellAddress', label: 'Address of the last cell' },
  ],
  BANK_STATEMENT: [
    { key: 'date', label: 'Date' },
    { key: 'time', label: 'Time' },
    { key: 'withdrawal', label: 'Withdrawal amount' },
    { key: 'deposit', label: 'Deposit amount' },
    { key: 'amount', label: 'Amount (one column)' },
    { key: 'drCr', label: 'Debit or credit flag' },
    { key: 'narration', label: 'Narration' },
    { key: 'referenceNo', label: 'Reference number' },
    { key: 'mode', label: 'Payment mode' },
    { key: 'balance', label: 'Balance' },
    { key: 'counterpartyName', label: 'Other party name' },
    { key: 'counterpartyAccount', label: 'Other party account' },
    { key: 'counterpartyIfsc', label: 'Other party IFSC' },
  ],
};

export const HOLDER_FIELDS = [
  { key: 'accountNumber', label: 'Account number', required: true },
  { key: 'ifsc', label: 'IFSC', required: true },
  { key: 'bankName', label: 'Bank name', required: true },
  { key: 'holderName', label: 'Holder name (optional)', required: false },
] as const;
export const EMPTY_HOLDER = { accountNumber: '', ifsc: '', bankName: '', holderName: '' };

/** Where a phone with foreign numbers most often comes from. India stands first and is the server's default. */
const COUNTRIES = ['IN', 'AE', 'AU', 'BD', 'CA', 'CN', 'GB', 'HK', 'KH', 'LA', 'LK', 'MM', 'MY', 'NG', 'NP', 'PH', 'PK', 'SA', 'SG', 'TH', 'US', 'VN'];
const countryName = new Intl.DisplayNames('en', { type: 'region' });
export const COUNTRY_CHOICES: FieldChoice[] = COUNTRIES.map((key) => ({ key, label: countryName.of(key) ?? key }));

export const TYPE_LABEL: Record<ImportType, string> = {
  CDR: 'Call records',
  BANK_STATEMENT: 'Bank statement',
};
