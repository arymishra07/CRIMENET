import prisma from '../../lib/db.js';
import { resolveExtractedPersons, type NameReading } from '../../services/entity-resolution.service.js';
import { isNotKnown, nameKey, namesListed } from '../../entity-resolution/name-key.js';
import { linkKnownOwners } from '../../entity-resolution/known-owners.service.js';
import { worthOf, type FileType } from '../../entity-resolution/source-worth.js';
import { suggestMatches } from '../../entity-resolution/suggest-matches.service.js';
import { requestGraphProjection } from '../../graph/request-projection.js';
import type { Party } from '../../parsers/doc/extract-parties.js';
import type { PersonRoleInCase } from '../../generated/prisma/enums.js';

/**
 * The extractor labels a person by the part they play when the text says so. A complainant is
 * recorded as a witness, the closest role the schema has that claims nothing against them; the
 * word itself is kept with the reading.
 *
 * "accused" is a model's guess from the wording, and a guess must not mark anyone a suspect.
 * That role is given only where the file itself lists the name in its accused field.
 */
const PERSON_LABELS = ['person', 'complainant', 'witness', 'victim', 'accused'];
const ACCUSED_FIELD = 'accused field';
/** Labels saying the person complains, saw it or suffered it. Such a record is never the accused's. */
const PROTECTED_PARTS: ReadonlyMap<string, PersonRoleInCase> = new Map([
  ['complainant', 'WITNESS'],
  ['witness', 'WITNESS'],
  ['victim', 'VICTIM'],
]);

type Fields = { accusedParticulars?: { value?: string }; informant?: { value?: string }; parties?: Party[] } | null;

/** What the form itself says, and the page each part of the file came from. */
async function formFields(evidenceFileId: string) {
  const chunks = await prisma.caseNarrativeEmbedding.findMany({
    where: { evidenceFileId },
    select: { id: true, page: true, recognizedFields: true, evidenceFile: { select: { sourceType: true, suggestedSourceType: true } } },
  });
  const fields = chunks.map((chunk) => chunk.recognizedFields as Fields);
  // Every part of a file carries the fields of the whole file.
  const once = (values: Array<string | undefined>) => [...new Set(values.filter((value): value is string => !!value))];
  return {
    accused: once(fields.map((field) => field?.accusedParticulars?.value)).flatMap(namesListed),
    informants: once(fields.map((field) => field?.informant?.value)).flatMap((value) => namesListed(value).slice(0, 1)),
    parties: fields.flatMap((field) => field?.parties ?? []),
    pages: new Map(chunks.map((chunk) => [chunk.id, chunk.page])),
    file: (chunks[0]?.evidenceFile ?? null) as FileType | null,
  };
}

interface Named {
  name: string;
  readings: NameReading[];
}

export async function linkEntitiesStep(input: { evidenceFileId: string; caseId: string }) {
  const extracted = await prisma.extractedEntity.findMany({
    where: { evidenceFileId: input.evidenceFileId, label: { in: PERSON_LABELS } },
    select: { text: true, normalized: true, label: true, chunkId: true },
  });
  const { accused, informants, parties, pages, file } = await formFields(input.evidenceFileId);

  const named = new Map<string, Named>();
  const add = async (name: string, reading: NameReading) => {
    const key = await nameKey(name);
    if (!key || isNotKnown(name)) return;
    const person = named.get(key) ?? { name, readings: [] };
    named.set(key, person);
    const same = (other: NameReading) =>
      other.wording === reading.wording && other.label === reading.label && other.page === reading.page;
    if (!person.readings.some(same)) person.readings.push(reading);
  };
  const keysOf = async (names: string[]) => new Set(await Promise.all(names.map(nameKey)));

  for (const entity of extracted) {
    const name = (entity.normalized || entity.text).trim();
    const page = (entity.chunkId && pages.get(entity.chunkId)) || null;
    if (name) await add(name, { wording: entity.text.trim() || name, label: entity.label, page });
  }
  // A name in a labelled field is a person whether or not the extractor noticed it.
  for (const party of parties) await add(party.name, { wording: party.name, label: party.as ?? 'name field', page: null });
  // Who a field names is taken only for people the file already gave us, not from the field's text.
  for (const [field, label] of [[informants, 'complainant'], [accused, ACCUSED_FIELD]] as const) {
    for (const wording of field) {
      if (named.has(await nameKey(wording))) await add(wording, { wording, label, page: null });
    }
  }
  if (named.size === 0) return 0;

  const inField = await keysOf(parties.map((party) => party.name));
  const suspects = await keysOf(accused);

  /** One record per name, and a second one for a name the file puts on both sides. */
  const sides: Array<Array<{ key: string; name: string; role: PersonRoleInCase; readings: NameReading[] }>> = [[], []];
  for (const [key, { name, readings }] of named) {
    const parts = readings.map((reading) => reading.label);
    const role: PersonRoleInCase = parts.includes('victim') ? 'VICTIM' : parts.some((part) => PROTECTED_PARTS.has(part)) ? 'WITNESS' : 'ASSOCIATE';
    if (!suspects.has(key)) sides[0]!.push({ key, name, role, readings });
    else if (role === 'ASSOCIATE') sides[0]!.push({ key, name, role: 'SUSPECT', readings });
    else {
      const accusing = (reading: NameReading) => reading.label === ACCUSED_FIELD || reading.label === 'accused';
      sides[0]!.push({ key, name, role, readings: readings.filter((reading) => !accusing(reading)) });
      sides[1]!.push({ key, name, role: 'SUSPECT', readings: readings.filter(accusing) });
    }
  }

  const resolved: Array<{ id: string }> = [];
  for (const people of sides) {
    if (people.length === 0) continue;
    resolved.push(
      ...(await resolveExtractedPersons(
        people.map((person) => person.name),
        input.caseId,
        input.evidenceFileId,
        new Map(people.map((person) => [person.name, person.role])),
        new Map(people.map((person) => [person.name, worthOf(file, inField.has(person.key) ? 'field' : 'prose').confidenceScore])),
        new Map(people.map((person) => [person.name, person.readings])),
      )),
    );
  }
  await linkKnownOwners(input.caseId);
  await suggestMatches(input.caseId, resolved.map((person) => person.id));
  if (resolved.length > 0) await requestGraphProjection([input.caseId]);
  return resolved.length;
}
