/**
 * Tells the sign-in page which ways in are set up here, so it offers only ones that work, and the
 * agency's own address, so it can warn a person who opened the page somewhere else.
 */
import { createAuthEndpoint } from 'better-auth/api';
import type { BetterAuthPlugin } from 'better-auth';

export const signInMethods = (methods: { google: boolean; oidc: boolean; address: string }) =>
  ({
    id: 'sign-in-methods',
    endpoints: {
      signInMethods: createAuthEndpoint('/sign-in-methods', { method: 'GET' }, async (ctx) => ctx.json(methods)),
    },
  }) satisfies BetterAuthPlugin;
