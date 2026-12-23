/**
 * Who may bring an account back in at the server itself: the officer directly below the station head, or the cyber
 * security head of the station, never for the own account. They prove it with a code of their own authenticator.
 *
 * This holds for the script. Whoever can start it can also change the database, which no check here can stop.
 */
import { createOTP } from '@better-auth/utils/otp';
import { symmetricDecrypt } from 'better-auth/crypto';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { countTry } from './wrong-codes.js';

const MAY_RECOVER = ['SUPERVISOR', 'CYBER_SECURITY_HEAD'];

export interface Recovery {
  target: string;
  operator: string;
  code: string;
}

export async function whoRecovers({ target, operator, code }: Recovery): Promise<{ targetId: string; operatorId: string }> {
  const account = await prisma.user.findUnique({ where: { email: target }, select: { id: true, policeStationId: true } });
  if (!account) throw AppError.notFound(404, 'There is no account with that email address.');
  const officer = await prisma.user.findUnique({ where: { email: operator }, select: { id: true, role: true, banned: true, policeStationId: true } });
  const invite = officer && await prisma.invitedUser.findUnique({ where: { email: operator }, select: { status: true } });
  if (!officer || officer.banned || invite?.status !== 'ACTIVE' || !MAY_RECOVER.includes(officer.role ?? '')) {
    throw AppError.forbidden(403, 'Only a supervisor, the officer directly below the station head, or the cyber security head of the station can do this. --operator is the email address of that account.');
  }
  if (officer.id === account.id) throw AppError.forbidden(403, 'Nobody resets their own account. The other of the two has to do it.');
  if (account.policeStationId && account.policeStationId !== officer.policeStationId) throw AppError.forbidden(403, 'That account belongs to another station.');

  const factor = await prisma.twoFactor.findFirst({ where: { userId: officer.id }, select: { secret: true } });
  if (!factor) throw AppError.forbidden(403, 'The officer who does this needs an authenticator of their own.');
  const { auth } = await import('../lib/auth.js');
  const { adapter, secretConfig } = await auth.$context;
  await countTry(adapter, officer.id);
  if (!(await createOTP(await symmetricDecrypt({ key: secretConfig, data: factor.secret })).verify(code))) throw AppError.forbidden(403, 'Wrong code. Give the present code of your own authenticator app.');
  return { targetId: account.id, operatorId: officer.id };
}
