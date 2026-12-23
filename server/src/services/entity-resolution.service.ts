import prisma from '../lib/db.js';
import type { PersonRoleInCase } from '../generated/prisma/enums.js';
import { metaphone } from 'metaphone';
import { transliterateIndicToLatin } from '../nlp/transliterate.service.js';
import { stripHonorifics } from '../entity-resolution/name-key.js';
import type { PersonProtectionMark } from '../generated/prisma/client.js';
import { lockPeopleOf, protectVictims, recordProgramMarks, standingIn } from '../sensitive/protection-marks.js';

export { nameKey, stripHonorifics } from '../entity-resolution/name-key.js';

export function generateIndicPhoneticKey(name: string): string {
  if (!name) return '';
  let key = name.toLowerCase();
  key = key.replace(/w/g, 'v');
  key = key.replace(/sh/g, 's').replace(/ś/g, 's').replace(/ṣ/g, 's');
  key = key.replace(/([bcdgjktp])h/g, '$1');
  key = key.replace(/ee/g, 'i').replace(/oo/g, 'u').replace(/aa/g, 'a');
  key = key.replace(/([a-z])\1+/g, '$1');
  return key;
}

/** For a caller that does not say where it read the name. */
const UNSURE = 0.5;

/** One place the file named a person: the words as written, the part they give, and the page. */
export interface NameReading {
  wording: string;
  label: string;
  page?: number | null;
}

/**
 * Records the people named in a file on the case. A record is reused only for the same file, so the
 * same name in another file is another record until an officer links them (`suggestMatches` asks).
 * Within one file the accused and everybody else are kept apart, whatever their names.
 */
export async function resolveExtractedPersons(
  personNames: string[],
  caseId: string,
  evidenceFileId?: string,
  roles: ReadonlyMap<string, PersonRoleInCase> = new Map(),
  /** How sure the file makes us of each name, 0 to 1. */
  confidence: ReadonlyMap<string, number> = new Map(),
  readings: ReadonlyMap<string, NameReading[]> = new Map(),
) {
  if (!personNames || personNames.length === 0) return [];
  
  const resolvedPersons: any[] = [];
  const marks: PersonProtectionMark[] = [];
  const uniqueNames = Array.from(new Set(personNames.map((n) => n.trim()))).filter(Boolean);
  if (uniqueNames.length === 0) return resolvedPersons;

  for (const rawName of uniqueNames) {
    const transliterated = await transliterateIndicToLatin(rawName);
    const cleaned = stripHonorifics(transliterated);
    if (!cleaned) continue;

    const nameNormalized = cleaned.toLowerCase();
    const phoneticKeyLat = metaphone(cleaned);
    const phoneticKeyIndic = generateIndicPhoneticKey(cleaned);

    const role = roles.get(rawName) ?? 'ASSOCIATE';

    await prisma.$transaction(async (tx) => {
      // Two files read at once can name the same person; without this each would add its own record.
      await lockPeopleOf(tx, caseId);
      const side = role === 'SUSPECT' ? ('SUSPECT' as const) : { not: 'SUSPECT' as const };
      // The record's own reading of this file is looked for first: after a merge it is the only
      // thing that still points at the record merged away.
      const known = evidenceFileId
        ? ((await tx.person.findFirst({
            where: { nameNormalized, nameReadings: { some: { evidenceFileId, role: side } } },
          })) ??
          // Read from this file before readings were kept.
          (await tx.person.findFirst({
            where: {
              nameNormalized,
              mentions: { some: { evidenceFileId } },
              nameReadings: { none: { evidenceFileId } },
              caseLinks: { some: { caseId, role: side } },
            },
          })))
        : null;

      // An officer may have merged that record since: what is read now belongs to the kept one.
      let person = known;
      while (person?.mergedIntoId) person = await tx.person.findUnique({ where: { id: person.mergedIntoId } });

      if (!person) {
        person = await tx.person.create({
          data: {
            fullName: rawName,
            nameNormalized,
            phoneticKeyLat,
            phoneticKeyIndic,
            status: 'UNIDENTIFIED',
            // Named by the extractor from a document; no officer has confirmed who this is.
            ...(evidenceFileId ? { identitySource: 'FIR_INFERRED' as const } : {}),
            caseLinks: {
              create: {
                caseId,
                role
              }
            }
          }
        });
      } else if (role !== 'ASSOCIATE') {
        // Another part in the same case is no new decision about the protection of the person.
        const { sensitivity } = await standingIn(tx, caseId, person.id);
        await tx.personCase.upsert({
          where: { personId_caseId_role: { personId: person.id, caseId, role } },
          create: { personId: person.id, caseId, role, sensitivity },
          update: {},
        });
      }
      // In the same transaction: a victim of a sexual offence is never on record without the protection.
      if (role === 'VICTIM') marks.push(...await protectVictims(tx, caseId, person.id));

      // Where the name came from, so an officer can check it against the page.
      if (evidenceFileId) {
        for (const { wording, label, page = null } of readings.get(rawName) ?? [{ wording: rawName, label: 'person' }]) {
          const reading = { personId: known?.id ?? person.id, evidenceFileId, wording, label, page };
          if (!(await tx.personNameReading.findFirst({ where: reading, select: { id: true } }))) {
            await tx.personNameReading.create({ data: { ...reading, role } });
          }
        }

        const mention = { personId: person.id, evidenceFileId };
        const sure = confidence.get(rawName) ?? UNSURE;
        await tx.personEvidenceMention.upsert({
          where: { personId_evidenceFileId: mention },
          create: { ...mention, confidence: sure },
          update: {},
        });
        // The same person can be in a field and in the text of one file; the better reading stands.
        await tx.personEvidenceMention.updateMany({
          where: { ...mention, confidence: { lt: sure } },
          data: { confidence: sure },
        });
      }

      resolvedPersons.push(person);
    });
  }

  await recordProgramMarks(marks);
  return resolvedPersons;
}
