/** Better Auth endpoints for local sign-in. Registered only when AUTH_DEV_LOGIN is on. */
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { setSessionCookie } from 'better-auth/cookies';
import type { BetterAuthPlugin, User } from 'better-auth';
import { z } from 'zod';
import { DEV_ROLES, devEmail, devName } from './dev-accounts.js';

export const devLogin = () =>
  ({
    id: 'dev-login',
    endpoints: {
      devAccounts: createAuthEndpoint('/dev/accounts', { method: 'GET' }, async (ctx) =>
        ctx.json({ accounts: DEV_ROLES.map((role) => ({ role, name: devName(role) })) }),
      ),
      devSignIn: createAuthEndpoint(
        '/dev/sign-in',
        { method: 'POST', body: z.object({ role: z.enum(DEV_ROLES) }) },
        async (ctx) => {
          const user = await ctx.context.adapter.findOne<User>({
            model: 'user',
            where: [{ field: 'email', value: devEmail(ctx.body.role) }],
          });
          if (!user) throw new APIError('NOT_FOUND', { message: 'Sample accounts are not seeded.' });
          const session = await ctx.context.internalAdapter.createSession(user.id);
          await setSessionCookie(ctx, { session, user });
          return ctx.json({ ok: true, role: ctx.body.role });
        },
      ),
    },
  }) satisfies BetterAuthPlugin;
