import { describe, it, expect } from 'bun:test';

// Regression for the baseline defect: `src/lib/auth.ts` imported a package that was not in
// package.json (`@better-auth/passkey`), so the server process died on start.
describe('smoke: server module graph', () => {
  it('loads the Better Auth configuration with all of its plugins', async () => {
    const { auth } = await import('../src/lib/auth.js');
    expect(typeof auth.handler).toBe('function');
    expect(typeof auth.api.getSession).toBe('function');
  });

  it('loads the route registry (every router file resolves)', async () => {
    const { registerRoutes } = await import('../src/routes/index.js');
    expect(typeof registerRoutes).toBe('function');
  });
});
