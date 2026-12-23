/** Request bodies of `POST /api/evidence/:id/import/preview` and `/commit`. */
import { isSupportedCountry, type CountryCode } from 'libphonenumber-js';
import { z } from 'zod';

const logicalField = z.enum([
  'aParty', 'bParty', 'callDate', 'callTime', 'callDatetime', 'duration', 'callType',
  'firstCellId', 'lastCellId', 'lac', 'imei', 'imsi', 'roamingCircle', 'direction', 'timeZone', 'serviceType',
  'firstCellPlace', 'lastCellPlace', 'firstCellLat', 'firstCellLng', 'firstCellAddress', 'lastCellAddress',
  'date', 'time', 'narration', 'referenceNo', 'withdrawal', 'deposit', 'amount', 'balance', 'drCr', 'mode',
  'counterpartyName', 'counterpartyAccount', 'counterpartyIfsc',
]);

const mapping = z.partialRecord(logicalField, z.string().max(100));
/** Which table of the file is meant and how it is written, where the server cannot tell or was wrong. */
const choices = {
  /** Place of the sheet in the workbook, from 0. */
  sheet: z.number().int().min(0).max(1000).optional(),
  /** Row of the headings as a spreadsheet numbers it. 0: the table has none. */
  headingRow: z.number().int().min(0).max(10_000_000).optional(),
  dateOrder: z.enum(['DMY', 'MDY']).optional(),
  /** Whether the first number of a call list is always the caller, or the phone the list belongs to. */
  firstNumber: z.enum(['CALLER', 'SUBSCRIBER']).optional(),
};
export const tableChoices = z.object(choices);
const importableType = z.enum(['CDR', 'BANK_STATEMENT']);
/** Whose numbers stand in a call table without a country code. India when nobody says otherwise. */
const country = z.custom<CountryCode>((code) => typeof code === 'string' && isSupportedCountry(code), 'Not a country code').optional();

export const importPreviewBodySchema = z.object({
  mapping: mapping.optional(),
  profile: z
    .object({
      id: z.string(),
      name: z.string(),
      fileType: importableType,
      headerMap: z.record(z.string(), logicalField),
      dateFormat: z.string().max(40),
    })
    .optional(),
  sourceType: importableType.optional(),
  country,
  ...choices,
});

/** Body of `POST /api/evidence/:id/unlock`. */
export const unlockBodySchema = z.object({ password: z.string().min(1, 'Enter the password of the file').max(200) });

export const importCommitBodySchema = z.object({
  mapping: mapping.optional(),
  profileId: z.string().max(100).optional(),
  sourceType: importableType.optional(),
  country,
  ...choices,
  holderAccountId: z.string().min(1).max(100).optional(),
  holderAccount: z
    .object({
      accountNumber: z.string().trim().regex(/^[A-Za-z0-9]{4,34}$/, 'Account number: 4 to 34 letters or digits'),
      ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'Not a valid IFSC'),
      bankName: z.string().trim().min(1).max(100),
      holderName: z.string().trim().min(1).max(200).optional(),
    })
    .optional(),
});
