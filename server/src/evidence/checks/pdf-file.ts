/** The two checks that only a PDF has: its signatures, and its text beside the pictures of its pages. */
import { latestSignatureCheck } from '../pdf-signatures.js';
import type { SignatureCheck, SignatureReport } from '../signature-report.js';
import { readTextCheck, type TextCheck } from '../text-check.js';
import { entry, readingEnded, type CheckedFile, type CheckReader } from './check-reader.js';
import type { CheckState } from './checks.schemas.js';
import type { Answer } from './clashes.js';

const PDF = 'application/pdf';
type Signature = SignatureReport['signatures'][number];

const isBroken = ({ bytes, changes, revocation, trust }: Signature) =>
  bytes === 'CHANGED' || bytes === 'INVALID' || changes.state === 'NOT_PERMITTED' || revocation.state === 'REVOKED' || trust.state === 'CHAIN_BROKEN';
const isSettled = ({ bytes, changes, revocation, trust, coverage }: Signature) =>
  bytes === 'INTACT' && (changes.state === 'NONE' || changes.state === 'PERMITTED') && revocation.state === 'NOT_REVOKED' && trust.state === 'TRUSTED'
  && (coverage?.state === 'WHOLE_FILE' || coverage?.state === 'WHOLE_REVISION');

function signaturesSay({ state, report }: SignatureCheck): [CheckState, string] {
  const all = report?.signatures ?? [];
  if (all.some((one) => !one.problem && isBroken(one))) return ['PROBLEM', 'A signature in this file does not hold, or something was changed after it that it does not allow.'];
  if (state === 'ERROR') return ['FAILED', 'The signatures in this file could not be checked.'];
  if (state !== 'CHECKED') return ['NOT_FINISHED', 'The signatures in this file have not been checked yet.'];
  if (report?.looseSignatureData) return ['NEEDS_OFFICER', 'The file holds signature data that belongs to no signature.'];
  if (all.length === 0) return ['NOT_POSSIBLE', 'The file has no digital signature, so there is nothing to check.'];
  if (!all.every(isSettled)) return ['NEEDS_OFFICER', 'The signed part is unchanged as far as it could be checked, but not everything about the signer or the signed part is known.'];
  return ['NO_PROBLEM_FOUND', 'The signatures hold. That does not show that what the file says is true.'];
}

export const signatures: CheckReader = {
  async read(file) {
    const check = await latestSignatureCheck(file);
    if (!check) return { checks: [] };
    const { report, checkedAt: at } = check;
    const rule = report && { id: report.tool, version: report.toolVersion };
    const [state, text] = signaturesSay(check);
    const answers = (report?.signatures ?? []).flatMap((one, i): Answer[] => {
      const about = `${file.id}:signature-${i}`;
      const said = { file: file.id, check: 'Signatures in the PDF', question: 'AS_SIGNED', about, read: null, place: { part: 'SIGNATURES', evidenceFileId: file.id, page: null }, at, rule, results: [] } as const;
      return one.problem ? [] : [
        ...(one.bytes === 'INTACT' ? [{ ...said, results: [], id: `${about}:bytes`, says: 'UNCHANGED' as const, text: 'The part of the file that was signed is unchanged.' }] : []),
        ...(one.changes.state === 'NOT_PERMITTED' ? [{ ...said, results: [], id: `${about}:after`, says: 'CHANGED' as const, text: 'After it was signed, something was added or changed that the signature does not allow.' }] : []),
      ];
    });
    return { checks: [entry(file, 'signatures', 'Signatures in the PDF', 'SIGNATURES', state, text, { at, rule })], answers };
  },
};

function textSays(file: CheckedFile, check: TextCheck | null): [CheckState, string] {
  if (!check) return ['NOT_FINISHED', readingEnded(file) ? 'This file was read before the two were compared. It has to be read again.' : 'The text and the pictures of the pages have not been compared yet.'];
  const pages = (count: number) => (count === 1 ? '1 page' : `${count} pages`);
  if (check.different.length) return ['NEEDS_OFFICER', `The text inside the file and the picture of the page differ on ${pages(new Set(check.different.map(({ page }) => page)).size)}. An officer has to look which is right.`];
  if (check.oneOnly.length) return ['NEEDS_OFFICER', `A value stands in only one of the two readings on ${pages(new Set(check.oneOnly.map(({ page }) => page)).size)}.`];
  const missing = check.pages.filter(({ notCompared }) => notCompared && notCompared !== 'no_text').length;
  if (missing) return ['FAILED', `${pages(missing)} of ${check.pages.length} could not be compared with the picture.`];
  const scanned = check.pages.filter(({ notCompared }) => notCompared === 'no_text').length;
  if (scanned === check.pages.length) return ['NOT_POSSIBLE', 'The file holds no text of its own, only pictures of pages, so there is nothing to compare.'];
  return ['NO_PROBLEM_FOUND', `The text inside the file and the pictures of its pages give the same values${scanned ? `. ${pages(scanned)} have no text of their own` : ''}.`];
}

export const textAndPicture: CheckReader = {
  forOthers: true,
  async read(file) {
    if (file.detectedMimeType !== PDF) return { checks: [] };
    const check = await readTextCheck(file.id);
    const [state, says] = textSays(file, check);
    const disputed = check ? [...check.different.map((value) => ({ ...value, oneOnly: false })), ...check.oneOnly.map((value) => ({ ...value, oneOnly: true }))] : [];
    const answers = disputed.map(({ page, file: inText, picture, rect, oneOnly }, i): Answer => ({
      id: `${file.id}:page-${page}:${i}`, file: file.id, check: 'Text and picture of the pages', question: 'PAGE_SAYS', about: `${file.id}:${page}`, says: { differs: rect, oneOnly },
      text: oneOnly ? 'Only one of the two readings of the page gives this value.' : 'The text inside the file and the picture of the page differ here.',
      read: `Text: ${inText ?? 'nothing'}. Picture: ${picture ?? 'nothing'}.`, place: { part: 'TEXT', evidenceFileId: file.id, page }, at: null, rule: null, results: [],
    }));
    const first = disputed[0]?.page ?? null;
    return { checks: [entry(file, 'text-and-picture', 'Text and picture of the pages', 'TEXT', state, says, { page: first })], answers };
  },
};
