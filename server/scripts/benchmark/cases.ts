/** The versioned list of cases: what goes in, what should come out, and which kind of source it stands for. */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export type Part = 'rules' | 'files' | 'series' | 'server';
/** One input for the rules. `read`, `recording` and so on name a file of the lists that make_inputs.py and draw.ts write. */
export type Input =
  | { read: string } | { fir: string } | { paper: string } | { signatures: string } | { recording: string }
  | { compare: { invoice: string; source: string; authority: 'AUTHENTICATED' | 'NOT_CONFIRMED' | 'UNAVAILABLE' | null; rounding?: 'EXACT' | 'WHOLE_RUPEE' } }
  | { frame: { picture: string; video: string } } | { pictures: [string, string] } | { texts: [string, string] }
  | { money: string } | { statements: string[] } | { names: string }
  /** A step of server-cases.ts. */
  | { server: string };

/** A plain value has to be equal. The others look into a list or a text, or allow several values. */
export type Wanted = string | number | boolean | null | { has: string | string[] } | { hasNot: string | string[] } | { oneOf: Array<string | number | boolean | null> } | { from: number; to: number };

export interface Case {
  id: string;
  title: string;
  /** Always true. A case about a real document does not belong here, see docs/real-fir-evaluation.md. */
  synthetic: true;
  module: string;
  area: string;
  family: string;
  input: Input;
  expect: Record<string, Wanted>;
  /** Answers that leave the question open. They are counted apart from wrong ones; null always counts as one. */
  open?: Record<string, Array<string | number | boolean>>;
  /** For cases on which two careful people could differ: what was decided, and why. */
  adjudication?: string;
  /** The module that first offered this. Older versions are not asked. */
  newIn?: string;
  /** What the case is about in the terms of the report. */
  about?: Array<'contradiction' | 'copy' | 'masking' | 'no-leak'>;
}
export interface Family { title: string; heldOut: boolean; /** How it came about; for held-out ones, what makes it new. */ source: string }
export interface Manifest { version: string; families: Record<string, Family>; notYetCovered: Array<{ what: string; why: string }>; cases: Case[] }

export const MANIFEST = join(import.meta.dir, 'manifest');

export function readManifest(folder = MANIFEST): Manifest {
  const { version, families, notYetCovered } = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as Omit<Manifest, 'cases'>;
  const cases = readdirSync(folder).filter((name) => name.startsWith('cases-')).sort().flatMap((name) => JSON.parse(readFileSync(join(folder, name), 'utf8')) as Case[]);
  return { version, families, notYetCovered, cases };
}

/** Which part of the benchmark a case runs in: what it needs decides. */
export function partOf({ input }: Case): Exclude<Part, 'series'> {
  if ('server' in input) return 'server';
  return 'money' in input || 'statements' in input || 'names' in input || 'texts' in input ? 'rules' : 'files';
}

/** One digest over all files, whatever line endings the checkout has. */
export function digestOf(files: string[]): string {
  const digest = createHash('sha256');
  for (const file of [...files].sort()) digest.update(readFileSync(file, 'utf8').replaceAll('\r\n', '\n')).update('\0');
  return digest.digest('hex');
}

/** One of the 125 checks of the research test matrix, and what tests it. A test is written as "file :: part of its name". */
export interface MatrixCheck { id: string; area: string; feature: string; coverage: 'covered' | 'part' | 'none'; cases: string[]; tests: string[]; note?: string }
export const readMatrix = (folder = MANIFEST) => (JSON.parse(readFileSync(join(folder, 'test-matrix.json'), 'utf8')) as { checks: MatrixCheck[] }).checks;
