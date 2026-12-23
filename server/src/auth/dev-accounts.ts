/**
 * Local sign-in accounts, one per role, used only with AUTH_DEV_LOGIN=true (never in
 * production). Every name says it is a sample so it cannot pass for a real officer.
 */
import type { PrismaClient, Role } from '../generated/prisma/client.js';

export const DEV_ROLES = ['INSPECTOR', 'SUPERVISOR', 'ANALYST', 'FORENSIC_EXPERT', 'ADMIN', 'AUDIT_LOGGER', 'STATION_HEAD', 'CYBER_SECURITY_HEAD', 'UPLOADER', 'PROSECUTOR'] as const;
export const DEV_STATION_CODE = 'SAMPLE-001';

export const devEmail = (role: string) => `dev.${role.toLowerCase().replace(/_/g, '-')}@example.test`;
/** Any address of the sample kind, so one left over from an older version is known too. */
export const isSampleAccount = (email: string | null | undefined) => /^dev\.[a-z-]+@example\.test$/i.test(email ?? '');
export const devName = (role: string) => `Sample ${role.toLowerCase().replace(/_/g, ' ')}`;

/** Creates (or repairs) the sample station, the accounts and their invitations. */
export async function ensureDevAccounts(db: PrismaClient): Promise<void> {
  const station = await db.policeStation.upsert({
    where: { code: DEV_STATION_CODE },
    update: {},
    create: { code: DEV_STATION_CODE, name: 'Sample station (fictional)', district: 'Sample district', state: 'Sample state' },
  });

  const account = (role: Role) =>
    db.user.upsert({
      where: { email: devEmail(role) },
      update: { role, policeStationId: station.id, banned: false },
      create: { email: devEmail(role), name: devName(role), emailVerified: true, role, policeStationId: station.id },
    });

  const admin = await account('ADMIN');
  const expiresAt = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000);
  for (const role of DEV_ROLES) {
    await account(role);
    await db.invitedUser.upsert({
      where: { email: devEmail(role) },
      update: { role, policeStationId: station.id, status: 'ACTIVE', expiresAt },
      create: { email: devEmail(role), role, policeStationId: station.id, status: 'ACTIVE', invitedById: admin.id, expiresAt },
    });
  }
}
