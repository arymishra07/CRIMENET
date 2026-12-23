/**
 * The people of the made-up ring, their phones and accounts, and the last step of seed-ring.ts: who owns what.
 * Runs inside the stack, where the database can be reached:
 *
 *   docker compose run --rm --no-deps setup bun scripts/dev/ring-people.ts
 */
export const FIR = 'RING-501';

export const PEOPLE = {
  vikram: { name: 'Vikram Rathore', phone: '9810000001' },
  sanjay: { name: 'Sanjay Rawat', phone: '9810000002' },
  imran: { name: 'Imran Qureshi', phone: '9810000003' },
  dinesh: { name: 'Dinesh Chauhan', phone: '9810000004' },
  harish: { name: 'Harish Yadav', phone: '9810000005' },
  naveen: { name: 'Naveen Bansal', phone: '9810000006' },
  meera: { name: 'Meera Pillai', phone: '9810000007' },
  amit: { name: 'Amit Choudhary', phone: '9810000008' },
  komal: { name: 'Komal Arora', phone: '9810000009' },
  suresh: { name: 'Suresh Bhatia', phone: '9810000010' },
  farhan: { name: 'Farhan Ali', phone: '9810000011' },
  arjun: { name: 'Arjun Mehta', phone: '9800000007' },
  manoj: { name: 'Manoj Tiwari', phone: '9810000013' },
  ravi: { name: 'Ravi Verma', phone: '9810000014' },
  sunita: { name: 'Sunita Sharma', phone: '9810000015' },
  anil: { name: 'Anil Kumar', phone: '9810000016' },
} as const;
export type Who = keyof typeof PEOPLE;

export interface Account { number: string; ifsc: string; bank: string; holder: string }
export const ACC: Record<string, Account> = {
  ravi: { number: '3100000014', ifsc: 'SBIN0000314', bank: 'SBI', holder: 'Ravi Verma' },
  sunita: { number: '3100000015', ifsc: 'SBIN0000315', bank: 'SBI', holder: 'Sunita Sharma' },
  anil: { number: '3100000016', ifsc: 'SBIN0000316', bank: 'SBI', holder: 'Anil Kumar' },
  amit: { number: '5010000008', ifsc: 'HDFC0000501', bank: 'HDFC', holder: 'Amit Choudhary' },
  komal: { number: '5020000009', ifsc: 'ICIC0000502', bank: 'ICICI', holder: 'Komal Arora' },
  suresh: { number: '5030000010', ifsc: 'SBIN0000503', bank: 'SBI', holder: 'Suresh Bhatia' },
  farhan: { number: '5040000011', ifsc: 'UTIB0000504', bank: 'AXIS', holder: 'Farhan Ali' },
  harish: { number: '6010000005', ifsc: 'PUNB0000601', bank: 'PNB', holder: 'Harish Yadav' },
  naveen: { number: '6020000006', ifsc: 'KKBK0000602', bank: 'KOTAK', holder: 'Naveen Bansal' },
  vikram: { number: '7010000001', ifsc: 'IDFB0000701', bank: 'IDFC', holder: 'Rathore Traders' },
  exchange: { number: '9990000001', ifsc: 'YESB0000999', bank: 'YES', holder: 'Coin Exchange Wallet' },
};

function ownershipSql(): string[] {
  const q = (s: string) => s.replace(/'/g, "''");
  const lines: string[] = [];
  for (const who of Object.values(PEOPLE)) {
    lines.push(`INSERT INTO ownership (id, "personId", "assetType", "phoneId", reliability, "confidenceScore", confirmed)
      SELECT 'own' || md5(p.id || ph.id), p.id, 'PHONE', ph.id, 'CORROBORATED', 1, true
      FROM person p JOIN person_case pc ON pc."personId" = p.id JOIN "case" c ON c.id = pc."caseId" AND c."firNumber" = '${FIR}'
      JOIN phone ph ON ph.number = '+91${who.phone}' WHERE p."fullName" = '${q(who.name)}'
      ON CONFLICT DO NOTHING;`);
  }
  for (const account of Object.values(ACC)) {
    const person = Object.values(PEOPLE).find((p) => p.name === account.holder);
    if (!person) continue;
    lines.push(`INSERT INTO ownership (id, "personId", "assetType", "bankAccountId", reliability, "confidenceScore", confirmed)
      SELECT 'own' || md5(p.id || b.id), p.id, 'BANK_ACCOUNT', b.id, 'CORROBORATED', 1, true
      FROM person p JOIN person_case pc ON pc."personId" = p.id JOIN "case" c ON c.id = pc."caseId" AND c."firNumber" = '${FIR}'
      JOIN bank_account b ON b."accountNumber" = '${account.number}' AND b.ifsc = '${account.ifsc}' WHERE p."fullName" = '${q(person.name)}'
      ON CONFLICT DO NOTHING;`);
  }
  // The boss's shell company is his account too.
  lines.push(`INSERT INTO ownership (id, "personId", "assetType", "bankAccountId", reliability, "confidenceScore", confirmed)
    SELECT 'own' || md5(p.id || b.id), p.id, 'BANK_ACCOUNT', b.id, 'CORROBORATED', 1, true
    FROM person p JOIN person_case pc ON pc."personId" = p.id JOIN "case" c ON c.id = pc."caseId" AND c."firNumber" = '${FIR}'
    JOIN bank_account b ON b."accountNumber" = '${ACC['vikram']!.number}' AND b.ifsc = '${ACC['vikram']!.ifsc}' WHERE p."fullName" = 'Vikram Rathore'
    ON CONFLICT DO NOTHING;`);
  return lines;
}

/** People the names service has not found, because it is not started, are added as an officer's list would name them. */
export async function addPeopleAndOwners(): Promise<void> {
  // Loaded here: seed-ring.ts also runs on a computer that has no settings for the server.
  const { default: prisma } = await import('../../src/lib/db.js');
  const { requestGraphProjection } = await import('../../src/graph/request-projection.js');
  const { resolveExtractedPersons } = await import('../../src/services/entity-resolution.service.js');
  const record = await prisma.case.findFirst({ where: { firNumber: FIR }, select: { id: true, personLinks: { select: { person: { select: { fullName: true } } } } } });
  if (!record) throw new Error(`${FIR} is not there yet. Run seed-ring.ts first.`);
  const there = new Set(record.personLinks.map(({ person }) => person.fullName));
  const missing = Object.values(PEOPLE).map(({ name }) => name).filter((name) => !there.has(name));
  if (missing.length > 0) {
    await resolveExtractedPersons(missing, record.id, undefined, new Map([PEOPLE.ravi, PEOPLE.sunita, PEOPLE.anil].map(({ name }) => [name, 'WITNESS'])));
  }
  for (const statement of ownershipSql()) await prisma.$executeRawUnsafe(statement);
  await requestGraphProjection([record.id]);
}

if (import.meta.main) {
  await addPeopleAndOwners();
  process.exit(0);
}
