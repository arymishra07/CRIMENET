/** Invites BOOTSTRAP_ADMIN_EMAIL as administrator. The stack's setup step does this too. */
import prisma from '../src/lib/db.js';
import { env } from '../src/env.js';
import { inviteFirstAdmin } from '../src/auth/first-admin.js';

const outcome = await inviteFirstAdmin(prisma, env.BOOTSTRAP_ADMIN_EMAIL);
console.log(
  outcome === 'invited'
    ? 'Administrator invitation created.'
    : outcome === 'exists'
      ? 'The administrator is already invited.'
      : 'BOOTSTRAP_ADMIN_EMAIL is not set; no administrator invited.',
);
await prisma.$disconnect();
