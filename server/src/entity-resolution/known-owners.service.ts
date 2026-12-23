/**
 * Links phones, accounts and vehicles to the people a case file lists them under.
 *
 * A call record or a statement never says whose number it is. A form that names a person and a
 * number does. The two can arrive in either order, so this runs after a file is read and after an
 * import, and goes over the whole case each time; what is already linked is left alone.
 *
 * Every link is a claim read by software: it is stored unconfirmed, and nothing here creates a person.
 */
import prisma from '../lib/db.js';
import { OwnedAssetType } from '../generated/prisma/client.js';
import type { Party, PartyAccount } from '../parsers/doc/extract-parties.js';
import { nameKey } from '../services/entity-resolution.service.js';
import { worthOf } from './source-worth.js';

type Asset = { phoneId: string } | { bankAccountId: string } | { vehicleId: string };

/**
 * The one record with this name read from this file, or null when there is none or more than one.
 * A form's number belongs to the person that form names, not to a namesake from another file.
 */
async function personInFile(evidenceFileId: string, name: string): Promise<string | null> {
  const nameNormalized = await nameKey(name);
  if (!nameNormalized) return null;
  const inFile = { some: { evidenceFileId } };
  const people = await prisma.person.findMany({
    where: { nameNormalized, OR: [{ nameReadings: inFile }, { mentions: inFile }, { mergedInto: { mentions: inFile } }] },
    select: { id: true, mergedIntoId: true },
  });
  const ids = new Set(people.map((person) => person.mergedIntoId ?? person.id));
  return ids.size === 1 ? [...ids][0]! : null;
}

/**
 * The account a form means. With its IFSC it is known exactly. Without one, only an account that
 * already moved money in this case will do, and only if a single bank has that number.
 */
async function accountFor(caseId: string, { accountNumber, ifsc }: PartyAccount): Promise<string | null> {
  if (ifsc) {
    const account = await prisma.bankAccount.upsert({
      where: { accountNumber_ifsc: { accountNumber, ifsc } },
      create: { accountNumber, ifsc, bankName: ifsc.slice(0, 4) },
      update: {},
      select: { id: true },
    });
    return account.id;
  }
  const inCase = { some: { caseId } };
  const accounts = await prisma.bankAccount.findMany({
    where: { accountNumber, OR: [{ transactionsSent: inCase }, { transactionsReceived: inCase }] },
    select: { id: true },
    take: 2,
  });
  return accounts.length === 1 ? accounts[0]!.id : null;
}

async function assetsOf(caseId: string, party: Party): Promise<Array<{ assetType: OwnedAssetType; asset: Asset }>> {
  const assets: Array<{ assetType: OwnedAssetType; asset: Asset }> = [];
  for (const number of party.phones) {
    const { id } = await prisma.phone.upsert({ where: { number }, create: { number }, update: {}, select: { id: true } });
    assets.push({ assetType: OwnedAssetType.PHONE, asset: { phoneId: id } });
  }
  for (const listed of party.accounts) {
    const id = await accountFor(caseId, listed);
    if (id) assets.push({ assetType: OwnedAssetType.BANK_ACCOUNT, asset: { bankAccountId: id } });
  }
  for (const plateNumber of party.vehicles) {
    const { id } = await prisma.vehicle.upsert({ where: { plateNumber }, create: { plateNumber }, update: {}, select: { id: true } });
    assets.push({ assetType: OwnedAssetType.VEHICLE, asset: { vehicleId: id } });
  }
  return assets;
}

/** Returns how many new links were made. */
export async function linkKnownOwners(caseId: string): Promise<number> {
  // Every part of a file carries the fields of the whole file.
  const files = await prisma.caseNarrativeEmbedding.findMany({
    where: { caseId },
    distinct: ['evidenceFileId'],
    select: {
      evidenceFileId: true,
      recognizedFields: true,
      evidenceFile: { select: { sourceType: true, suggestedSourceType: true } },
    },
  });

  let linked = 0;
  for (const { evidenceFileId, recognizedFields, evidenceFile } of files) {
    if (!evidenceFileId) continue;
    const parties = (recognizedFields as { parties?: Party[] } | null)?.parties ?? [];
    const worth = worthOf(evidenceFile, 'field');

    for (const party of parties) {
      if (party.phones.length + party.accounts.length + party.vehicles.length === 0) continue;
      const personId = await personInFile(evidenceFileId, party.name);
      if (!personId) continue;
      for (const { assetType, asset } of await assetsOf(caseId, party)) {
        // The unique index cannot stop repeats here: the unused asset columns are NULL.
        const held = await prisma.ownership.findFirst({ where: { personId, assetType, ...asset }, select: { id: true } });
        if (held) continue;
        await prisma.ownership.create({
          data: { personId, assetType, ...asset, sourceEvidenceId: evidenceFileId, ...worth, confirmed: false },
        });
        linked += 1;
      }
    }
  }
  return linked;
}
