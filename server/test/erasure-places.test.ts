/** The list of places against the real schema: nothing left out, the order possible, and what blocks it said correctly. */
import { describe, expect, it } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { NO_CASE_DATA, PLACES, type Place } from '../src/ops/erasure/places.js';

const PRISMA = join(import.meta.dir, '../prisma');
const schema = readdirSync(join(PRISMA, 'schema')).map((file) => readFileSync(join(PRISMA, 'schema', file), 'utf8')).join('\n');
const places: readonly Place[] = PLACES;

interface Model { name: string; table: string; fields: string[]; pointsTo: Array<{ model: string; onDelete: string }> }

const models: Model[] = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map(([, name, body]) => {
  const lines = body!.split('\n').map((line) => line.replace(/\/\/.*$/, '').trim()).filter(Boolean);
  return {
    name: name!,
    table: /@@map\("(\w+)"\)/.exec(body!)?.[1] ?? name!,
    fields: lines.filter((line) => /^\w+\s+\S/.test(line)).map((line) => line.split(/\s+/)[0]!),
    pointsTo: lines.flatMap((line) => {
      const relation = /^\w+\s+(\w+)(\??)\s+.*@relation\(.*fields:/.exec(line);
      if (!relation) return [];
      const onDelete = /onDelete:\s*(\w+)/.exec(line)?.[1] ?? (relation[2] ? 'SetNull' : 'Restrict');
      return [{ model: relation[1]!, onDelete }];
    }),
  };
});

/** Tables where a migration makes the database refuse a DELETE. */
const refuses = new Set<string>();
for (const folder of readdirSync(join(PRISMA, 'migrations')).filter((name) => /^\d/.test(name))) {
  const sql = readFileSync(join(PRISMA, 'migrations', folder, 'migration.sql'), 'utf8');
  for (const [, table] of sql.matchAll(/BEFORE (?:UPDATE OR )?DELETE(?: OR UPDATE)? ON "(\w+)"/g)) refuses.add(table!);
  for (const [block] of sql.matchAll(/DO \$\$[\s\S]*?\$\$;/g)) {
    if (/BEFORE [A-Z ]*DELETE/.test(block)) for (const [, table] of (/ARRAY\[([\s\S]*?)\]/.exec(block)?.[1] ?? '').matchAll(/'(\w+)'/g)) refuses.add(table!);
  }
}

/** The tables that a model or a list of models leaves out, in words that say what to do. */
function unnamed(known: Model[]): string[] {
  const named = new Set<string>([...places.flatMap((place) => place.model ?? []), ...NO_CASE_DATA]);
  return known.filter(({ name }) => !named.has(name)).map(({ name }) => `${name}: add it to src/ops/erasure/places.ts`);
}

const POINTS_TO_A_CASE = /^(linked)?case(Id)?$|evidence|threadId|storageKey/i;

describe('the places that hold data of a case', () => {
  it('reads the schema', () => {
    expect(models.length).toBeGreaterThan(90);
    expect(refuses).toContain('audit_log');
    expect(refuses).toContain('finding');
    expect(refuses).not.toContain('media_reading');
  });

  it('name every model, once', () => {
    expect(unnamed(models)).toEqual([]);
    const named = [...places.flatMap((place) => place.model ?? []), ...NO_CASE_DATA];
    expect(new Set(named).size).toBe(named.length);
    expect(named.filter((name) => !models.some((model) => model.name === name))).toEqual([]);
    expect(new Set(places.map((place) => place.id)).size).toBe(places.length);
  });

  it('would miss a table added tomorrow', () => {
    const tomorrow: Model = { name: 'SuspectNote', table: 'suspect_note', fields: ['id', 'caseId'], pointsTo: [] };
    expect(unnamed([...models, tomorrow])).toEqual(['SuspectNote: add it to src/ops/erasure/places.ts']);
  });

  it('do not leave out a model that points to a case or a file', () => {
    const holding = new Set<string>(places.flatMap((place) => (place.model && place.plan !== 'STAYS' && place.plan !== 'BY_HAND' ? place.model : [])));
    const wrong = models.filter(({ name, fields, pointsTo }) =>
      (NO_CASE_DATA as readonly string[]).includes(name) &&
      // Its caseId is an inquiry about an officer.
      name !== 'InsiderRestriction' &&
      (fields.some((field) => POINTS_TO_A_CASE.test(field)) || pointsTo.some(({ model }) => holding.has(model))));
    expect(wrong.map(({ name }) => name)).toEqual([]);
  });

  it('take rows before the rows they point to', () => {
    const at = new Map(places.flatMap((place, index) => (place.model && place.plan === 'REMOVE' ? [[place.model as string, index] as const] : [])));
    const tooEarly = models.flatMap(({ name, pointsTo }) =>
      pointsTo.filter(({ model, onDelete }) => model !== name && onDelete === 'Restrict' && (at.get(name) ?? -1) > (at.get(model) ?? Infinity)).map(({ model }) => `${name} after ${model}`));
    expect(tooEarly).toEqual([]);
  });

  it('say what the database refuses to delete, and nothing that it does not', () => {
    const placeOf = new Map(places.flatMap((place) => (place.model ? [[place.model as string, place] as const] : [])));
    const stuck = (model: Model) => refuses.has(model.table) || placeOf.get(model.name)?.plan !== 'REMOVE';
    for (const model of models) {
      const place = placeOf.get(model.name);
      if (place?.plan !== 'REMOVE') continue;
      const pointing = models.filter((child) => child.name !== model.name && placeOf.has(child.name) && stuck(child) && child.pointsTo.some((to) => to.model === model.name && to.onDelete === 'Restrict'));
      const expected = [...(refuses.has(model.table) ? [model.name] : []), ...pointing.map((child) => child.name)];
      expect({ place: place.id, blockedBy: [...(place.blockedBy ?? [])].sort() }).toEqual({ place: place.id, blockedBy: expected.sort() });
    }
  });

  it('keep the ledger and the audit log, and name the backups', () => {
    const plan = (id: string) => places.find((place) => place.id === id)?.plan;
    expect(['ledger', 'AuditLog', 'backups', 'EvidenceVersion'].map(plan)).toEqual(['STAYS', 'STAYS', 'STAYS', 'STAYS']);
    expect(places.filter((place) => place.plan !== 'REMOVE' && !place.note).map((place) => place.id)).toEqual([]);
  });
});
