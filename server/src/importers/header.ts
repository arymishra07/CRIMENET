/** Which column of a table holds what. A heading in any script keeps its letters, and every column keeps a name of its own. */
import { createRequire } from 'node:module';
import type { ColumnMapping, ImportProfileDef, ProfileMatchResult } from './types.js';

const known = new Map<string, string>();

/** Lower case, letters and digits only, of every script. Two spellings of one letter are one. */
export function normaliseHeader(raw: string): string {
  let name = known.get(raw);
  if (name === undefined) {
    name = raw.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu, '');
    // The same few headings are asked for once in every row.
    if (known.size < 5000) known.set(raw, name);
  }
  return name;
}

let builtin: ImportProfileDef[] | null = null;

export async function loadBuiltinProfiles(): Promise<ImportProfileDef[]> {
  const require = createRequire(import.meta.url);
  builtin ??= [
    require('./profiles/generic-cdr.profile.json') as ImportProfileDef,
    require('./profiles/generic-bank.profile.json') as ImportProfileDef,
  ];
  return builtin;
}

/** What a heading stands for. "Balance (INR )" is a balance and "Amount Rs." an amount. */
export function fieldOf(name: string, profile: ImportProfileDef): string | undefined {
  const fields = profile.headerMap;
  return fields[name] ?? fields[name.replace(/(?:inr|rs|rupees|₹)$/, '')];
}

/** The day the money counts from may stand beside the day of the payment, which is the one that happened. */
const isSecondChoice = (name: string) => /^value(?:date|dt)$/.test(name);

/** The first column of each kind. A later one of the same kind is never put in its place without a word. */
export function suggestMapping(names: readonly string[], profile: ImportProfileDef): ColumnMapping {
  const mapping: Record<string, string> = {};
  for (const name of names) {
    const field = fieldOf(name, profile);
    if (field && (!(field in mapping) || (isSecondChoice(mapping[field]!) && !isSecondChoice(name)))) mapping[field] = name;
  }
  return mapping as ColumnMapping;
}

/** Enough to make a record of a row: a day, and an amount or two numbers. */
export function isUsable(mapping: ColumnMapping, fileType: ImportProfileDef['fileType']): boolean {
  if (fileType === 'CDR') return Boolean(mapping.aParty && mapping.bParty && (mapping.callDate || mapping.callDatetime));
  return Boolean(mapping.date && (mapping.amount || mapping.withdrawal || mapping.deposit));
}

export async function matchProfile(
  headings: readonly string[],
  extraProfiles: ImportProfileDef[] = [],
  fileType?: ImportProfileDef['fileType'],
): Promise<ProfileMatchResult> {
  const names = headings.map(normaliseHeader);
  const profiles = [...(await loadBuiltinProfiles()), ...extraProfiles].filter((profile) => !fileType || profile.fileType === fileType);
  let best: { profile: ImportProfileDef; mapping: ColumnMapping; fields: number } | null = null;
  for (const profile of profiles) {
    const mapping = suggestMapping(names, profile);
    const fields = Object.keys(mapping).length + (isUsable(mapping, profile.fileType) ? 100 : 0);
    if (!best || fields > best.fields) best = { profile, mapping, fields };
  }
  const matched = best !== null && best.fields >= 100;
  return {
    matched,
    profile: matched ? best!.profile : null,
    score: matched ? 1 : 0,
    needsMapping: !matched,
    suggestedMapping: best?.mapping ?? {},
    detectedHeaders: names,
  };
}

/** The values of a row by what they mean. */
export function applyMapping(rawRow: Record<string, string>, mapping: ColumnMapping): Record<string, string> {
  const named: Record<string, string> = {};
  for (const heading in rawRow) named[normaliseHeader(heading)] = rawRow[heading]!;
  const result: Record<string, string> = {};
  for (const [field, name] of Object.entries(mapping)) {
    const value = name ? named[name] : undefined;
    if (value !== undefined) result[field] = value;
  }
  return result;
}
