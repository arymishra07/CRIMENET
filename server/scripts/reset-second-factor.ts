/**
 * For an administrator who is locked out and has no other administrator to ask. Needs access to the
 * server itself. Only a supervisor, the officer directly below the station head, or the cyber security head of the
 * station can do it, with a code of their own authenticator, and not for their own account. Removes the second factor
 * of one account and signs it out; the audit log and an alert name the officer and the reason. The account still has
 * to sign in with Google or OIDC.
 *
 *   bun scripts/reset-second-factor.ts --email <account> --operator <your own account> --code <code of your app> --reason "<why, and how identity was checked>"
 */
import { parseArgs } from 'node:util';
import prisma from '../src/lib/db.js';
import { whoRecovers } from '../src/auth/recovery-operator.js';
import { resetSecondFactor } from '../src/auth/second-factor-reset.service.js';

const { values } = parseArgs({ options: { email: { type: 'string' }, operator: { type: 'string' }, code: { type: 'string' }, reason: { type: 'string' } } });
const target = values.email?.toLowerCase().trim();
const operator = values.operator?.toLowerCase().trim();
const code = values.code?.trim();
const reason = values.reason?.trim();

if (!target || !operator || !code || !reason || reason.length < 10) {
  console.error('Needed: --email, --operator (the email address of your own account), --code (from your own authenticator app) and --reason (at least 10 characters).');
  process.exit(1);
}
try {
  const { targetId, operatorId } = await whoRecovers({ target, operator, code });
  await resetSecondFactor(targetId, { operatorId }, reason);
  console.log('Second factor removed and the account signed out. It is in the audit log.');
} catch (error) {
  console.error(error instanceof Error ? error.message : 'It could not be done.');
  process.exitCode = 1;
}
await prisma.$disconnect();
