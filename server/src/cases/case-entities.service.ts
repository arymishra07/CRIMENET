/**
 * The people, phones, accounts, vehicles and linked cases stored against one case.
 * A protected subject (BNS s.72, JJ Act s.74) is never named here, and nothing that
 * identifies them (number, account, plate, profile id) leaves the server.
 */
import prisma from '../lib/db.js';
import { buildCaseScope } from '../auth/case-access.service.js';
import type { SessionUser } from '../auth/session-user.js';

const LIST_LIMIT = 20;
const LINK_ROW_LIMIT = 200;

export interface CasePeople {
  links: Array<{
    id: string;
    personId: string;
    role: string;
    sensitivity: string;
    person: {
      fullName: string | null;
      aliases: string[];
      isMinor: boolean;
      identitySource?: string | null;
      nameNormalized?: string | null;
      caseLinks: Array<{ id: string }>;
    };
  }>;
  /** Everybody who is not named here. */
  protectedIds: Set<string>;
  /** Of those, the records nobody marked: they carry exactly the name of the protected person given here. */
  sameName: Map<string, string>;
}

type Named = { fullName: string | null; aliases?: string[]; nameNormalized?: string | null };
const written = (names: Array<string | null | undefined>) => names.flatMap((name) => (name?.trim() ? [name.trim().toLowerCase()] : []));

/**
 * Two papers that name one person make two records until an officer joins them, and a second record would give the
 * hidden name away. For each of `others` that has a name of one of `marked`: whose it is.
 */
export function withSameName(marked: Array<{ personId: string; person: Named }>, others: Array<{ personId: string; person: Named }>): Map<string, string> {
  const names = new Map(marked.flatMap(({ personId, person }) => written([person.fullName, person.nameNormalized, ...(person.aliases ?? [])]).map((name) => [name, personId] as const)));
  return new Map(others.flatMap(({ personId, person }) => {
    const whose = written([person.fullName, person.nameNormalized]).map((name) => names.get(name)).find((id) => id !== undefined);
    return whose && whose !== personId ? [[personId, whose] as const] : [];
  }));
}

/** Who stays hidden from an officer who has opened the names of `shown` with a reason. */
export function stillHidden({ protectedIds, sameName }: Pick<CasePeople, 'protectedIds' | 'sameName'>, shown: string[]): Set<string> {
  if (shown.length === 0) return protectedIds;
  return new Set([...protectedIds].filter((id) => !shown.includes(id) && !shown.includes(sameName.get(id) ?? id)));
}

export async function loadCasePeople(caseId: string): Promise<CasePeople> {
  const links = await prisma.personCase.findMany({
    where: { caseId },
    orderBy: { addedAt: 'asc' },
    select: {
      id: true,
      personId: true,
      role: true,
      sensitivity: true,
      person: {
        select: {
          fullName: true,
          aliases: true,
          isMinor: true,
          identitySource: true,
          nameNormalized: true,
          // Protection follows the person: a protected link in any case hides them here too.
          caseLinks: { where: { sensitivity: { not: 'NONE' } }, select: { id: true }, take: 1 },
        },
      },
    },
  });
  const isMarked = (l: (typeof links)[number]) => l.sensitivity !== 'NONE' || l.person.isMinor || l.person.caseLinks.length > 0;
  const marked = new Set(links.filter(isMarked).map((l) => l.personId));
  const sameName = withSameName(links.filter((l) => marked.has(l.personId)), links.filter((l) => !marked.has(l.personId)));
  return { links, protectedIds: new Set([...marked, ...sameName.keys()]), sameName };
}

/** `shown`: the people whose names this officer opened, with a reason, in this sign-in. */
export function peopleList(people: CasePeople, shown: string[] = []) {
  const { links, protectedIds, sameName } = people;
  const hiddenIds = stillHidden(people, shown);
  const byPerson = new Map<string, {
    key: string;
    personId: string | null;
    name: string | null;
    aliases: string[];
    roles: string[];
    protected: boolean;
    /** Protected, and opened by this officer for this sign-in. */
    shown: boolean;
    /** What an officer or the program said. Null: not marked in this case. */
    mark: { sensitivity: string; under18: boolean } | null;
    /** Hidden only because a protected person of the case has the same name. */
    sameName: boolean;
    identitySource: string | null;
  }>();
  for (const link of links) {
    const existing = byPerson.get(link.personId);
    if (existing) {
      existing.roles.push(link.role);
      continue;
    }
    const hidden = hiddenIds.has(link.personId);
    const sensitivity = links.find((l) => l.personId === link.personId && l.sensitivity !== 'NONE')?.sensitivity ?? 'NONE';
    byPerson.set(link.personId, {
      key: link.id,
      personId: hidden ? null : link.personId,
      name: hidden ? null : link.person.fullName,
      aliases: hidden ? [] : link.person.aliases,
      roles: [link.role],
      protected: protectedIds.has(link.personId),
      shown: protectedIds.has(link.personId) && !hidden,
      mark: sensitivity !== 'NONE' || link.person.isMinor ? { sensitivity, under18: link.person.isMinor } : null,
      sameName: sameName.has(link.personId),
      identitySource: hidden ? null : (link.person.identitySource ?? null),
    });
  }
  // Two records with one name are one name that is hidden.
  return { total: byPerson.size, protectedCount: protectedIds.size - sameName.size, items: [...byPerson.values()] };
}

export async function protectedAssets(protectedIds: Set<string>) {
  const claims = protectedIds.size
    ? await prisma.ownership.findMany({
        where: { personId: { in: [...protectedIds] } },
        select: { phoneId: true, bankAccountId: true, vehicleId: true },
      })
    : [];
  return new Set(claims.flatMap((c) => [c.phoneId, c.bankAccountId, c.vehicleId]).filter((id): id is string => !!id));
}

/** Adds up rows grouped on two different columns and keeps the busiest ids. */
function busiest(rows: Array<{ id: string | null; count: number }>) {
  const counts = new Map<string, number>();
  for (const { id, count } of rows) {
    if (id) counts.set(id, (counts.get(id) ?? 0) + count);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  return { total: ranked.length, top: ranked.slice(0, LIST_LIMIT) };
}

export async function phoneList(caseId: string, people: CasePeople) {
  const [callers, callees, hidden] = await Promise.all([
    prisma.callRecord.groupBy({ by: ['callerPhoneId'], where: { caseId }, _count: { _all: true } }),
    prisma.callRecord.groupBy({ by: ['calleePhoneId'], where: { caseId }, _count: { _all: true } }),
    protectedAssets(people.protectedIds),
  ]);
  const { total, top } = busiest([
    ...callers.map((r) => ({ id: r.callerPhoneId, count: r._count._all })),
    ...callees.map((r) => ({ id: r.calleePhoneId, count: r._count._all })),
  ]);
  const phones = await prisma.phone.findMany({
    where: { id: { in: top.map(([id]) => id) } },
    select: { id: true, number: true, carrier: true },
  });
  const byId = new Map(phones.map((p) => [p.id, p]));
  return {
    total,
    items: top.map(([id, callCount], index) => {
      const masked = hidden.has(id);
      return {
        key: masked ? `protected-${index}` : id,
        number: masked ? null : (byId.get(id)?.number ?? null),
        carrier: masked ? null : (byId.get(id)?.carrier ?? null),
        protected: masked,
        callCount,
      };
    }),
  };
}

export async function accountList(caseId: string, people: CasePeople) {
  const [from, to, hidden] = await Promise.all([
    prisma.transaction.groupBy({ by: ['fromAccountId'], where: { caseId }, _count: { _all: true } }),
    prisma.transaction.groupBy({ by: ['toAccountId'], where: { caseId }, _count: { _all: true } }),
    protectedAssets(people.protectedIds),
  ]);
  const { total, top } = busiest([
    ...from.map((r) => ({ id: r.fromAccountId, count: r._count._all })),
    ...to.map((r) => ({ id: r.toAccountId, count: r._count._all })),
  ]);
  const accounts = await prisma.bankAccount.findMany({
    where: { id: { in: top.map(([id]) => id) } },
    select: { id: true, accountNumber: true, bankName: true },
  });
  const byId = new Map(accounts.map((a) => [a.id, a]));
  return {
    total,
    items: top.map(([id, transactionCount], index) => {
      const masked = hidden.has(id);
      return {
        key: masked ? `protected-${index}` : id,
        accountNumber: masked ? null : (byId.get(id)?.accountNumber ?? null),
        bankName: masked ? null : (byId.get(id)?.bankName ?? null),
        protected: masked,
        transactionCount,
      };
    }),
  };
}

/** Vehicles claimed by evidence filed under this case. The owner is named only if on the case. */
export async function vehicleList(caseId: string, people: CasePeople) {
  const [claims, hidden] = await Promise.all([
    prisma.ownership.findMany({
      where: { assetType: 'VEHICLE', vehicleId: { not: null }, sourceEvidence: { caseId } },
      select: {
        personId: true,
        vehicleId: true,
        confirmed: true,
        vehicle: { select: { plateNumber: true, vehicleType: true } },
      },
    }),
    protectedAssets(people.protectedIds),
  ]);
  const names = new Map(people.links.map((l) => [l.personId, l.person.fullName]));
  const byVehicle = new Map(claims.map((c) => [c.vehicleId as string, c]));
  const items = [...byVehicle.entries()].map(([vehicleId, c], index) => {
    const masked = hidden.has(vehicleId);
    return {
      key: masked ? `protected-${index}` : vehicleId,
      plateNumber: masked ? null : (c.vehicle?.plateNumber ?? null),
      vehicleType: masked ? null : (c.vehicle?.vehicleType ?? null),
      ownerName: masked ? null : (names.get(c.personId) ?? null),
      ownershipConfirmed: c.confirmed,
      protected: masked,
    };
  });
  return { total: items.length, items: items.slice(0, LIST_LIMIT) };
}

/** Other cases the caller can already open that name one of this case's people. */
export async function linkedCaseList(caseId: string, user: SessionUser, people: CasePeople) {
  const personIds = [...new Set(people.links.map((l) => l.personId))];
  if (personIds.length === 0) return { total: 0, items: [] };

  const scope = await buildCaseScope(user);
  const rows = await prisma.personCase.findMany({
    where: { personId: { in: personIds }, caseId: { not: caseId }, case: scope },
    take: LINK_ROW_LIMIT,
    orderBy: { addedAt: 'desc' },
    select: {
      personId: true,
      sensitivity: true,
      person: { select: { fullName: true, isMinor: true } },
      case: {
        select: {
          id: true,
          firNumber: true,
          firYear: true,
          offenseType: true,
          status: true,
          classification: true,
          policeStation: { select: { name: true } },
        },
      },
    },
  });

  type Linked = (typeof rows)[number]['case'] & { sharedPeople: Array<{ name: string | null; protected: boolean }> };
  const cases = new Map<string, Linked>();
  const seen = new Set<string>();
  for (const row of rows) {
    const entry = cases.get(row.case.id) ?? { ...row.case, sharedPeople: [] };
    cases.set(row.case.id, entry);
    if (seen.has(`${row.case.id}:${row.personId}`)) continue;
    seen.add(`${row.case.id}:${row.personId}`);
    const masked = row.sensitivity !== 'NONE' || row.person.isMinor || people.protectedIds.has(row.personId);
    entry.sharedPeople.push({ name: masked ? null : row.person.fullName, protected: masked });
  }
  return { total: cases.size, items: [...cases.values()].slice(0, LIST_LIMIT) };
}
