/** The sample station and sign-in accounts, in a process of its own because it needs the server's settings. */
import { ensureDevAccounts } from '../../src/auth/dev-accounts.js';
import prisma from '../../src/lib/db.js';

await ensureDevAccounts(prisma);
await prisma.$disconnect();
