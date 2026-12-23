/**
 * What belongs to one case only, and what another case also uses. Nothing here is decided by guessing: when it is
 * not clear that a record is this case's alone, it counts as shared and stays.
 */
import type { Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../types/app-error.js';

type Tx = Prisma.TransactionClient;

export interface Scope {
  db: Tx;
  caseId: string;
  /** Every file of the case, and those no other case relies on. */
  files: Prisma.EvidenceFileWhereInput;
  ownFiles: Prisma.EvidenceFileWhereInput;
  people: Prisma.PersonWhereInput;
  ownPeople: Prisma.PersonWhereInput;
  ownerships: Prisma.OwnershipWhereInput;
  ownOwnerships: Prisma.OwnershipWhereInput;
  phones: Prisma.PhoneWhereInput;
  ownPhones: Prisma.PhoneWhereInput;
  accounts: Prisma.BankAccountWhereInput;
  ownAccounts: Prisma.BankAccountWhereInput;
  vehicles: Prisma.VehicleWhereInput;
  ownVehicles: Prisma.VehicleWhereInput;
  locations: Prisma.LocationWhereInput;
  ownLocations: Prisma.LocationWhereInput;
}

/** The people of a case, found once. */
interface Pinned { people: Prisma.PersonWhereInput; ownPeople: Prisma.PersonWhereInput }

/** More people than this in one case are not looked up: the answer says so, and nothing is counted. */
export const MOST_PEOPLE = 10_000;

/**
 * The scope with the people of the case named by their ids. One statement that says who is this case's alone
 * holds about ninety sub-queries, and Postgres needs many seconds only to plan it. So the people are found first,
 * and each way somebody can be used elsewhere is asked as a small statement of its own.
 */
export async function pinnedScope(db: Tx, caseId: string): Promise<Scope> {
  const { people, usedElsewhere } = peopleOf(caseId);
  const select = { id: true } as const;
  const every = await db.person.findMany({ where: people, select, take: MOST_PEOPLE + 1 });
  if (every.length > MOST_PEOPLE) {
    throw AppError.conflict(409, `This case names more than ${MOST_PEOPLE} people. Its inventory cannot be made here and has to be counted by hand.`);
  }
  const ids = every.map(({ id }) => id);
  const shared = new Set<string>();
  if (ids.length > 0) {
    for (const use of usedElsewhere) {
      for (const { id } of await db.person.findMany({ where: { AND: [{ id: { in: ids } }, use] }, select })) shared.add(id);
    }
  }
  return caseScope(db, caseId, { people: { id: { in: ids } }, ownPeople: { id: { in: ids.filter((id) => !shared.has(id)) } } });
}

const elsewhereThan = (caseId: string) => ({ caseId: { not: caseId } });

/** The files no other case relies on. */
function ownFilesOf(caseId: string): Prisma.EvidenceFileWhereInput {
  const elsewhere = elsewhereThan(caseId);
  return {
    caseId,
    NOT: {
      OR: [
        // Another case's records name it as their source, its warrant rests on it, or it was given access to it.
        { callRecords: { some: elsewhere } },
        { transactions: { some: elsewhere } },
        { coOccurrences: { some: elsewhere } },
        { warrantOrderFor: { some: elsewhere } },
        { accessRequestItems: { some: { status: { in: ['APPROVED', 'APPROVED_AS_VIEW'] }, request: { linkedCaseId: { not: caseId } } } } },
      ],
    },
  };
}

/** Who the case names, and every way one of them can also be used by another case. One of these is enough to stay. */
function peopleOf(caseId: string): { people: Prisma.PersonWhereInput; usedElsewhere: Prisma.PersonWhereInput[] } {
  const elsewhere = elsewhereThan(caseId);
  const otherFiles: Prisma.EvidenceFileWhereInput = { NOT: ownFilesOf(caseId) };
  /** Named by a case or a file, whichever one `of` picks. */
  const named = (inCase: Prisma.PersonCaseWhereInput, file: Prisma.EvidenceFileWhereInput): Prisma.PersonWhereInput[] => [
    { caseLinks: { some: inCase } },
    { mentions: { some: { evidenceFile: file } } },
    { nameReadings: { some: { evidenceFile: file } } },
    { faceEmbeddings: { some: { evidenceFile: file } } },
  ];
  const direct = named({ caseId }, { caseId });
  const directlyElsewhere = named(elsewhere, otherFiles);
  return {
    // A record that was joined to one of this case is about the same person.
    people: { OR: [...direct, { mergedInto: { OR: direct } }, { mergedFrom: { some: { OR: direct } } }] },
    usedElsewhere: [
      ...directlyElsewhere,
      ...directlyElsewhere.map((use) => ({ mergedInto: use })),
      ...directlyElsewhere.map((use) => ({ mergedFrom: { some: use } })),
      { coOccurrencesAsA: { some: elsewhere } },
      { coOccurrencesAsB: { some: elsewhere } },
      { ownershipClaims: { some: { sourceEvidence: otherFiles } } },
      { associationsAsA: { some: { sourceEvidence: otherFiles } } },
      { associationsAsB: { some: { sourceEvidence: otherFiles } } },
    ],
  };
}

function caseScope(db: Tx, caseId: string, { people, ownPeople }: Pinned): Scope {
  const elsewhere = elsewhereThan(caseId);
  const files: Prisma.EvidenceFileWhereInput = { caseId };
  const ownFiles = ownFilesOf(caseId);

  const ownerships: Prisma.OwnershipWhereInput = { OR: [{ person: people }, { sourceEvidence: files }] };
  const ownOwnerships: Prisma.OwnershipWhereInput = { OR: [{ person: ownPeople }, { sourceEvidence: ownFiles }] };
  const claimed = { ownershipClaims: { some: ownerships } };
  const claimedElsewhere = { ownershipClaims: { some: { NOT: ownOwnerships } } };

  const phones: Prisma.PhoneWhereInput = { OR: [{ callsAsCaller: { some: { caseId } } }, { callsAsCallee: { some: { caseId } } }, claimed] };
  const accounts: Prisma.BankAccountWhereInput = { OR: [{ transactionsSent: { some: { caseId } } }, { transactionsReceived: { some: { caseId } } }, claimed] };
  const vehicles: Prisma.VehicleWhereInput = claimed;
  const locations: Prisma.LocationWhereInput = { OR: [{ coOccurrences: { some: { caseId } } }, { physicalProximities: { some: { sourceEvidence: files } } }] };
  return {
    db, caseId, files, ownFiles, people, ownPeople, ownerships, ownOwnerships, phones, accounts, vehicles, locations,
    ownPhones: { ...phones, NOT: { OR: [{ callsAsCaller: { some: elsewhere } }, { callsAsCallee: { some: elsewhere } }, claimedElsewhere] } },
    ownAccounts: { ...accounts, NOT: { OR: [{ transactionsSent: { some: elsewhere } }, { transactionsReceived: { some: elsewhere } }, claimedElsewhere] } },
    ownVehicles: { ...vehicles, NOT: claimedElsewhere },
    ownLocations: {
      ...locations,
      NOT: { OR: [{ coOccurrences: { some: elsewhere } }, { physicalProximities: { some: { NOT: { sourceEvidence: ownFiles } } } }] },
    },
  };
}
