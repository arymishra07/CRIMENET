/**
 * Turns "record that X is Y" into records of this case. The model supplies only the names the
 * officer wrote; every id is found here, so none can be made up or borrowed from another case.
 */
import prisma from '../lib/db.js';
import type { WriteProposal } from '../rag/state.js';
import { caseAssets, plain } from './case-assets.js';

export interface ChangeRequest {
  kind: 'associate' | 'family' | 'mentioned_in' | 'owns';
  person: string;
  other: string;
}

export type ResolvedChange = { proposal: WriteProposal } | { problem: string };

type Found<T> = { item: T } | { problem: string };

function pick<T>(wanted: string, items: T[], names: (item: T) => string[], what: string): Found<T> {
  const needle = wanted.trim().toLowerCase();
  let matches = items.filter((item) => names(item).some((name) => name.toLowerCase() === needle));
  if (matches.length === 0 && needle.length >= 3) {
    matches = items.filter((item) => names(item).some((name) => name.toLowerCase().includes(needle)));
  }
  if (matches.length === 1) return { item: matches[0]! };
  if (matches.length === 0) return { problem: `There is no ${what} matching "${wanted}" on this case.` };
  return {
    problem: `More than one ${what} matches "${wanted}": ${matches.map((m) => names(m)[0]).join(', ')}. Say which one you mean.`,
  };
}

function casePersons(caseId: string) {
  return prisma.person.findMany({
    where: { caseLinks: { some: { caseId } } },
    select: { id: true, fullName: true, aliases: true, isMinor: true },
  });
}

const HOW_TO_ASK =
  'Say who should be linked to what, for example "Record that A is an associate of B", "Record that A is the brother of B" or "Record that A uses the number 9800000000".';

export async function resolveChange(caseId: string, question: string, change: ChangeRequest | null): Promise<ResolvedChange> {
  if (!change?.person?.trim() || !change.other?.trim()) return { problem: HOW_TO_ASK };
  const reasoning = `Asked in the case chat: "${question}"`;
  const persons = await casePersons(caseId);
  const names = (p: (typeof persons)[number]) => [p.fullName ?? p.aliases[0] ?? '', ...p.aliases].filter(Boolean);

  const person = pick(change.person, persons, names, 'person');
  if ('problem' in person) return person;
  const who = names(person.item)[0]!;

  if (change.kind === 'associate' || change.kind === 'family') {
    const family = change.kind === 'family';
    const other = pick(change.other, persons, names, 'person');
    if ('problem' in other) return other;
    if (other.item.id === person.item.id) return { problem: 'Both names point to the same person.' };
    if (person.item.isMinor || other.item.isMinor) return { problem: `A minor cannot be recorded as ${family ? 'family' : 'an associate'} here.` };
    const known = await prisma.familyOrAssociate.findFirst({
      where: {
        associationType: family ? 'FAMILY' : 'ASSOCIATE',
        OR: [
          { personAId: person.item.id, personBId: other.item.id },
          { personAId: other.item.id, personBId: person.item.id },
        ],
      },
      select: { id: true },
    });
    if (known) return { problem: `${who} and ${names(other.item)[0]} are already recorded as ${family ? 'family' : 'associates'}.` };
    return {
      proposal: { type: 'LinkPersonToPerson', personAId: person.item.id, personBId: other.item.id, relationshipType: family ? 'FAMILY' : 'ASSOCIATED_WITH', reasoning },
    };
  }

  if (change.kind === 'mentioned_in') {
    const files = await prisma.evidenceFile.findMany({ where: { caseId }, select: { id: true, originalFileName: true } });
    const file = pick(change.other, files, (f) => [f.originalFileName], 'file');
    if ('problem' in file) return file;
    const known = await prisma.personEvidenceMention.findFirst({
      where: { personId: person.item.id, evidenceFileId: file.item.id },
      select: { id: true },
    });
    if (known) return { problem: `${who} is already recorded in ${file.item.originalFileName}.` };
    return {
      proposal: { type: 'LinkPersonToEvidence', personId: person.item.id, evidenceFileId: file.item.id, relationshipType: 'MENTIONED_IN', reasoning },
    };
  }

  // A number is often written without its country code.
  const wanted = plain(change.other);
  const matches = (await caseAssets(caseId)).filter(
    (a) => plain(a.label) === wanted || (a.type === 'Phone' && wanted.length >= 10 && plain(a.label).endsWith(wanted)),
  );
  if (matches.length !== 1) {
    return {
      problem: matches.length
        ? `More than one record matches "${change.other}". Give the full number.`
        : `No phone, account or vehicle "${change.other}" appears in this case's records.`,
    };
  }
  const asset = matches[0]!;
  const column = { Phone: 'phoneId', BankAccount: 'bankAccountId', Vehicle: 'vehicleId' }[asset.type];
  const known = await prisma.ownership.findFirst({ where: { personId: person.item.id, [column]: asset.id }, select: { id: true } });
  if (known) return { problem: `${who} is already recorded as holding ${asset.label}.` };
  return { proposal: { type: 'LinkPersonToAsset', personId: person.item.id, assetId: asset.id, assetType: asset.type, reasoning } };
}
