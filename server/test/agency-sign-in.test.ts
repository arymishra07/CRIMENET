/** Signing in with the agency's own identity provider: an invented one on this computer, through the real callback. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { discoveryAddress } from '../src/config/features.js';
import { addOfficer, emptyStore, memoryAuth, memoryDb } from './helpers/sign-in.js';

const store = emptyStore();
const audited: Array<{ action: string; metadata?: Record<string, unknown> | null }> = [];
mock.module('../src/lib/db.js', () => ({ default: memoryDb(store) }));
mock.module('../src/audit/audit.service.js', () => {
  const record = async (entry: (typeof audited)[number]) => void audited.push(entry);
  return { audit: { record, recordRead: record }, logAuditAction: record };
});

const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
const jwk = { ...(await exportJWK(publicKey)), kid: 'invented', alg: 'RS256', use: 'sig' };
let person: Record<string, unknown> = {};
let nonce: string | null = null;
let forged = false;
const provider: Bun.Server<undefined> = Bun.serve({
  hostname: '127.0.0.1', port: 0,
  routes: {
    '/realm/.well-known/openid-configuration': (): Response => {
      const issuer: string = `http://127.0.0.1:${provider.port}/realm`;
      return Response.json({
        issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/keys`,
        id_token_signing_alg_values_supported: ['RS256'], response_types_supported: ['code'], subject_types_supported: ['public'],
      });
    },
    '/realm/keys': () => Response.json({ keys: [jwk] }),
    '/realm/token': async () => {
      const key = forged ? (await generateKeyPair('RS256')).privateKey : privateKey;
      const idToken = await new SignJWT({ ...person, ...(nonce ? { nonce } : {}) })
        .setProtectedHeader({ alg: 'RS256', kid: 'invented' })
        .setIssuer(`http://127.0.0.1:${provider.port}/realm`).setAudience('crimenet').setIssuedAt().setExpirationTime('5m').sign(key);
      return Response.json({ access_token: 'invented', token_type: 'Bearer', expires_in: 300, id_token: idToken });
    },
  },
  fetch: () => new Response('not found', { status: 404 }),
});
afterAll(() => void provider.stop(true));

const { env } = await import('../src/env.js');
const saved = { issuer: env.OIDC_ISSUER, id: env.OIDC_CLIENT_ID, secret: env.OIDC_CLIENT_SECRET, scopes: env.OIDC_SCOPES };
env.OIDC_ISSUER = `http://127.0.0.1:${provider.port}/realm`;
env.OIDC_CLIENT_ID = 'crimenet';
env.OIDC_CLIENT_SECRET = 'invented-client-secret';
env.OIDC_SCOPES = undefined;
const { browser } = await memoryAuth(store);
afterAll(() => {
  env.OIDC_ISSUER = saved.issuer;
  env.OIDC_CLIENT_ID = saved.id;
  env.OIDC_CLIENT_SECRET = saved.secret;
  env.OIDC_SCOPES = saved.scopes;
});

beforeEach(() => {
  for (const rows of Object.values(store)) rows.length = 0;
  audited.length = 0;
  forged = false;
  person = { sub: 'agency-1', email: 'invited@example.test', email_verified: true, name: 'Invented Officer' };
});

async function signIn() {
  const officer = browser();
  const start = await officer.post('/sign-in/social', { provider: 'oidc', callbackURL: '/home', errorCallbackURL: '/login' });
  expect(start.status).toBe(200);
  const asked = new URL(start.body.url);
  nonce = asked.searchParams.get('nonce');
  const back = await officer.get(`/callback/oidc?code=ok&state=${asked.searchParams.get('state')}`);
  return { asked, back };
}

describe('the sign-in of the agency itself', () => {
  it('is offered to the sign-in page', async () => {
    expect((await browser().get('/sign-in-methods')).body).toMatchObject({ oidc: true });
  });

  it('asks for the email address and the name, or nobody could be recognised', async () => {
    const { asked } = await signIn();
    expect(asked.origin + asked.pathname).toBe(`http://127.0.0.1:${provider.port}/realm/authorize`);
    expect(asked.searchParams.get('scope')!.split(' ')).toEqual(expect.arrayContaining(['openid', 'email', 'profile']));
  });

  it('lets an invited officer in and writes one sign-in', async () => {
    store['invitedUser']!.push({ id: 'i1', email: 'invited@example.test', role: 'ANALYST', policeStationId: 'ps-1', status: 'PENDING', expiresAt: new Date(Date.now() + 60_000) });
    const { back } = await signIn();
    expect(back.location).toBe('/home');
    expect(store['user']![0]).toMatchObject({ email: 'invited@example.test', role: 'ANALYST' });
    expect(audited.map(({ action }) => action)).toEqual(['LOGIN']);
  });

  it('lets an officer in who has an account already', async () => {
    addOfficer(store, 'u1', 'invited@example.test');
    const { back } = await signIn();
    expect(back.location).toBe('/home');
    expect(store['session']![0]).toMatchObject({ userId: 'u1' });
  });

  it('sends back someone who is not invited, with the reason', async () => {
    const { back } = await signIn();
    expect(back.location).toStartWith('/login?error=not_invited');
    expect(store['session']).toHaveLength(0);
  });

  it('refuses an answer that the provider did not sign', async () => {
    addOfficer(store, 'u1', 'invited@example.test');
    forged = true;
    const { back } = await signIn();
    expect(back.location).toStartWith('/login?error=');
    expect(store['session']).toHaveLength(0);
  });
});

describe('the address of the provider', () => {
  it('may be the issuer or its description', () => {
    const full = 'https://id.example.test/realm/.well-known/openid-configuration';
    for (const given of ['https://id.example.test/realm', 'https://id.example.test/realm/', full]) expect(discoveryAddress(given)).toBe(full);
  });
});
