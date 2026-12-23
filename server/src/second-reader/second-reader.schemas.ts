import { z } from 'zod';
import { SECOND_READER_FEATURES } from '../config/claude-models.js';
import { FIR_FIELDS, type FirFieldName } from '../parsers/pdf/fir-critical.js';
import { BILL_FIELD_NAMES } from './bill-fields.js';
import { REGIONS } from './settings.js';

const firField = z.enum(Object.keys(FIR_FIELDS) as [FirFieldName, ...FirFieldName[]]);
const page = z.number().int().min(1);

export const askBody = z.discriminatedUnion('part', [
  z.object({ part: z.literal('fir-fields'), page, field: firField }).strict(),
  z.object({ part: z.literal('bill-fields'), page }).strict(),
]);

const TODAY = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
export const approvalBody = z.object({
  approvedBy: z.string().trim().min(3).max(200),
  reference: z.string().trim().min(3).max(200),
  approvedOn: z.iso.date().refine((day) => day <= TODAY(), 'An approval cannot be from the future'),
  region: z.enum(REGIONS),
}).strict();

/** The last time a place was asked about. An error is never an empty answer. */
const askedSchema = z.object({
  state: z.enum(['RUNNING', 'DONE', 'ERROR']),
  why: z.string().nullable(),
  model: z.string().nullable(),
  at: z.iso.datetime(),
  /** The page holds words that are meant for software. They were not followed. */
  instructionInDocument: z.boolean(),
  /** Quotes that do not stand where the reader said. They were thrown away. */
  dropped: z.number().int(),
}).nullable();

export const secondReaderViewSchema = z.object({
  /** Empty: switched off. `refusal` says why this file is not read by it. */
  parts: z.array(z.object({ part: z.enum(SECOND_READER_FEATURES), refusal: z.string().nullable() })),
  report: z.array(z.object({
    field: firField, page, file: z.string().nullable(), picture: z.string().nullable(), asked: askedSchema,
    third: z.object({ text: z.string().nullable(), missing: z.enum(['unreadable', 'not_there']).nullable(), sameAs: z.enum(['both', 'file', 'picture', 'neither']).nullable() }).nullable(),
  })),
  bill: z.object({
    pages: z.array(z.object({ page, asked: askedSchema, missing: z.array(z.object({ field: z.enum(BILL_FIELD_NAMES), why: z.enum(['unreadable', 'not_there', 'not_clear']) })) })),
    fields: z.array(z.object({
      field: z.enum(BILL_FIELD_NAMES), ours: z.string().nullable(), open: z.enum(['NOT_FOUND', 'UNREADABLE', 'CONFLICTING']).nullable(),
      second: z.array(z.object({ page, quote: z.string(), value: z.string().nullable(), unit: z.string().optional(), agreement: z.enum(['SAME', 'DIFFERS', 'ONLY_SECOND_READER']) })),
    })),
  }).nullable(),
});
export type SecondReaderView = z.infer<typeof secondReaderViewSchema>;

export const statusSchema = z.object({
  provider: z.string(), model: z.string(), keySet: z.boolean(), sendsPictures: z.boolean(),
  highestClass: z.enum(['NONE', 'ROUTINE', 'SENSITIVE', 'RESTRICTED']),
  parts: z.array(z.object({ part: z.enum(SECOND_READER_FEATURES), refusal: z.string().nullable() })),
  /** US dollars. `limit` is null when the owner has set none. */
  month: z.object({ from: z.iso.datetime(), spent: z.string(), limit: z.string().nullable(), calls: z.number().int(), errors: z.number().int(), dropped: z.number().int() }),
  approval: z.object({
    id: z.string(), provider: z.string(), region: z.enum(REGIONS), approvedBy: z.string(), reference: z.string(), approvedOn: z.iso.date(), recordedAt: z.iso.datetime(), recordedBy: z.string(),
  }).nullable(),
});
export type SecondReaderStatus = z.infer<typeof statusSchema>;
