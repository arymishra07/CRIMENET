/** Reads an FIR that has no case yet, for the form only, and writes its fingerprint to the ledger. Nothing else is made from it. */
import { Prisma } from '../generated/prisma/client.js';
import { anchorOnLedger } from '../ledger/ledger-client.service.js';
import prisma from '../lib/db.js';
import { compareReadings } from '../parsers/pdf/compare-readings.js';
import { readPdf } from '../parsers/pdf/extract-pages.js';
import { readFirForm } from '../parsers/pdf/fir-form.js';
import { checkPicture, fieldsOnPicture, readPicture } from '../parsers/image/chunk-image.js';
import { readWorkingCopy } from './copies/working-copy.js';
import { asScanned } from './fir-attach.js';
import { mayOpen } from './scan-state.js';
import { accountIn, textCheckOf, type TextCheck } from './text-check.js';

/** The entry names the evidence file this becomes, so the ledger holds it from the upload on. */
export async function anchorIntake(id: string): Promise<boolean> {
  const intake = await prisma.firIntake.findUnique({ where: { id }, select: { sha256Hash: true, ledgerTxId: true, state: true } });
  // Once it belongs to a case, the evidence file has its own way to the ledger, with its own retries.
  if (!intake || intake.ledgerTxId || intake.state !== 'OPEN') return false;
  const entry = await anchorOnLedger({ type: 'EVIDENCE_HASH', resourceType: 'EvidenceFile', resourceId: id, payloadHash: intake.sha256Hash });
  if (!entry || entry.status === 'tamper') {
    await prisma.firIntake.update({ where: { id }, data: { ledgerState: entry ? 'CONFLICT' : 'FAILED' } });
    return false;
  }
  const anchor = await prisma.ledgerAnchor.create({
    data: { ledgerSeq: BigInt(entry.seq), ledgerEntryId: entry.id, resourceType: 'EvidenceFile', resourceId: id, anchorType: 'EVIDENCE_HASH' },
  });
  await prisma.firIntake.update({ where: { id }, data: { ledgerTxId: anchor.id, ledgerState: 'RECORDED' } });
  return true;
}

async function read(bytes: Buffer, mimeType: string): Promise<TextCheck | null> {
  if (mimeType === 'application/pdf') {
    const { pages, readings } = await readPdf(bytes);
    const checks = compareReadings(readings);
    return readings.length === 0 ? null : textCheckOf(readings.map(({ page }, i) => ({ page, check: checks[i]! })), accountIn(readFirForm(pages)));
  }
  const page = await readPicture(bytes, mimeType);
  if (!page?.fileReading) return null;
  return textCheckOf([{ page: 1, check: checkPicture(page) }], accountIn(fieldsOnPicture(page.text?.trim() ?? '').recognizedFields));
}

/** Throws when it could not be read, so that the job is tried again. */
export async function readIntake(id: string): Promise<void> {
  const intake = await prisma.firIntake.findUnique({ where: { id } });
  if (!intake || intake.state !== 'OPEN' || intake.readAt || !mayOpen(asScanned(intake))) return;
  const check = await read(await readWorkingCopy(id), intake.detectedMimeType);
  // Once the intake has ended, nothing read from it is kept here.
  await prisma.firIntake.updateMany({
    where: { id, state: 'OPEN' }, data: { reading: check ? (check as unknown as Prisma.InputJsonObject) : Prisma.DbNull, readAt: new Date(), readError: null },
  });
}

export const noteNotRead = (id: string) =>
  prisma.firIntake.updateMany({ where: { id, state: 'OPEN', readAt: null }, data: { readError: 'The FIR could not be read. Fill in the form yourself.' } });
