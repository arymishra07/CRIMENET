/**
 * Looks for files of the same case that may be copies of one file, and proposes the links. It decides
 * nothing: each link waits for an officer. The very same bytes are never two files of a case, so there is
 * no exact copy to find here, and another case is never looked at or mentioned.
 */
import prisma from '../lib/db.js';
import { currentRun, recordRun, type NewObservation } from '../provenance/check-run.service.js';
import { hasEnoughText, likeness, textPrint, type Contents } from './near-copies.js';
import { pictureFingerprint } from './picture-fingerprint.js';
import { mayOpen, SCAN_FIELDS } from './scan-state.js';
import { unreadPages } from './unread-pages.js';

/** Raise it when the rules or the fingerprint change. */
const VERSION = '2';
const FINGERPRINT = 'picture_fingerprint';
/** The closest ones only, or a hundred copies would propose thousands of links. */
const MOST_PROPOSED = 5;
const BATCH = 20;

const FILE = {
  id: true, uploadedAt: true, detectedMimeType: true, ...SCAN_FIELDS, version: { select: { documentId: true } },
} as const;

export const copiesTopic = (evidenceFileId: string) => `copies:${evidenceFileId}`;

async function textsOf(ids: string[]): Promise<Map<string, string>> {
  const parts = await prisma.caseNarrativeEmbedding.findMany({
    where: { evidenceFileId: { in: ids } }, orderBy: { chunkIndex: 'asc' }, select: { evidenceFileId: true, textSnippet: true },
  });
  const texts = new Map<string, string>();
  for (const { evidenceFileId, textSnippet } of parts) texts.set(evidenceFileId!, `${texts.get(evidenceFileId!) ?? ''}\n${textSnippet}`);
  return texts;
}

export async function findCopies(caseId: string, evidenceFileId: string): Promise<void> {
  const startedAt = new Date();
  const now = await currentRun(caseId, copiesTopic(evidenceFileId));
  const files = (await prisma.evidenceFile.findMany({ where: { caseId, isTripwire: false }, select: FILE })).filter(mayOpen);
  const file = files.find(({ id }) => id === evidenceFileId);
  if (!file) return;

  const mine: Contents = {
    text: textPrint((await textsOf([file.id])).get(file.id) ?? ''),
    picture: file.detectedMimeType.startsWith('image/') ? await pictureFingerprint(file) : null,
  };
  // Nothing in it to compare: the file stays listed as not compared.
  if (!hasEnoughText(mine.text) && !mine.picture) return;

  const seen = await prisma.observation.findMany({
    where: { caseId, kind: FINGERPRINT }, select: { evidenceVersionId: true, normalizedValue: true },
  });
  const pictures = new Map(seen.map((row) => [row.evidenceVersionId, row.normalizedValue]));
  const documentOf = (row: (typeof files)[number]) => row.version?.documentId ?? row.id;
  const others = files.filter((other) => documentOf(other) !== documentOf(file));

  const found = [];
  for (let at = 0; at < others.length; at += BATCH) {
    const batch = others.slice(at, at + BATCH);
    const texts = await textsOf(batch.map(({ id }) => id));
    for (const other of batch) {
      const alike = likeness(mine, { text: textPrint(texts.get(other.id) ?? ''), picture: pictures.get(other.id) ?? null });
      if (alike) found.push({ other, alike });
    }
  }
  const closest = found.sort((a, b) => b.alike.closeness - a.alike.closeness).slice(0, MOST_PROPOSED);

  const observations: NewObservation[] = mine.picture
    ? [{ id: crypto.randomUUID(), evidenceVersionId: file.id, kind: FINGERPRINT, rawValue: null, normalizedValue: mine.picture, place: null }]
    : [];
  // What nobody could read may be different, so such a file is never called the same.
  const unread = await unreadPages({ id: { in: [file.id, ...closest.map(({ other }) => other.id)] } });
  const relationships = closest.map(({ other, alike: { how, same, onlyInFirst, onlyInSecond } }) => {
    // The file that came later is called the copy, so both directions give one link.
    const later = file.uploadedAt > other.uploadedAt || (+file.uploadedAt === +other.uploadedAt && file.id > other.id);
    return {
      fromVersionId: later ? file.id : other.id,
      toVersionId: later ? other.id : file.id,
      kind: 'DUPLICATE_OF' as const,
      detail: { how, same: same && !unread.has(file.id) && !unread.has(other.id), onlyInFrom: later ? onlyInFirst : onlyInSecond, onlyInTo: later ? onlyInSecond : onlyInFirst },
    };
  });
  await recordRun({
    caseId, topic: copiesTopic(file.id), method: 'near-copies', methodVersion: VERSION, startedAt, expectedVersion: now?.version ?? 0,
    evidenceVersionIds: [file.id, ...closest.map(({ other }) => other.id)],
  }, { observations, relationships });
}
