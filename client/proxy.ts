/**
 * Next.js edge proxy (formerly middleware) — route-level auth gating.
 *
 * Runs on the Edge Runtime before any protected page renders. If the Better
 * Auth session cookie is absent, the request is redirected to /login with a
 * `callbackUrl` so the user lands back on the intended page after sign-in.
 *
 * This is distinct from (and complementary to) the <CanAccess> component
 * (UI gating) and server-component `requireAuth()` calls:
 *   - Proxy fires BEFORE the page renders — the user never sees a flash
 *     of protected content or triggers a data-fetch against the API.
 *   - <CanAccess> fires AFTER rendering — hides UI elements but can't block
 *     a direct navigation or an API call made via URL bar.
 *
 * Session detection strategy:
 *   Better Auth sets a cookie whose name depends on the configured secret.
 *   The canonical check is against the cookie name "better-auth.session_token"
 *   (or "__Secure-better-auth.session_token" in production with HTTPS).
 *   We check for the presence of the cookie — the actual validity check
 *   (expiry, signature) is done by the server on every API call. Edge
 *   proxy only needs to gate navigation, not verify cryptographic
 *   integrity, so a cookie-presence check is the right tradeoff here.
 *
 * Build-spec reference: §13.5 (v5 gap — frontend route gating).
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import {
  isProtectedRoute,
  isUnauthenticatedRoute,
  authRoutes,
} from './features/auth/lib/auth-routes';

// Better Auth session cookie names (presence-only check — validity is server-side).
const cookiePrefix = process.env.BETTER_AUTH_COOKIE_PREFIX || 'crimenet';
const SESSION_COOKIE_NAMES = [
  `${cookiePrefix}_session_token`,
  `${cookiePrefix}.session_token`,
  `__Secure-${cookiePrefix}_session_token`,
  `__Secure-${cookiePrefix}.session_token`,
];

function hasSessionCookie(request: NextRequest): boolean {
  return SESSION_COOKIE_NAMES.some((name) => request.cookies.has(name));
}

export function proxy(request: NextRequest): NextResponse {
  const { pathname } = request.nextUrl;
  const isLoggedIn = hasSessionCookie(request);

  // Protected route + no session → redirect to /login with callbackUrl.
  if (isProtectedRoute(pathname) && !isLoggedIn) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = authRoutes.login;
    loginUrl.searchParams.set('callbackUrl', pathname);
    return NextResponse.redirect(loginUrl);
  }

  // Already logged in → don't show the login page; send to dashboard. Not when the API has just
  // said the session is over, or has just refused a sign-in: the cookie alone cannot tell.
  const { searchParams } = request.nextUrl;
  if (isUnauthenticatedRoute(pathname) && isLoggedIn && !searchParams.has('expired') && !searchParams.has('error')) {
    const dashboardUrl = request.nextUrl.clone();
    dashboardUrl.pathname = authRoutes.dashboard;
    dashboardUrl.searchParams.delete('callbackUrl');
    return NextResponse.redirect(dashboardUrl);
  }

  return NextResponse.next();
}

export const config = {
  /**
   * Run on all routes EXCEPT:
   *   - Next.js internals (_next/static, _next/image)
   *   - Favicon and other files from public/ (matched by extension)
   *   - API routes (auth/evidence/etc — the server handles their own auth)
   *
   * Using a negative lookahead to exclude static/api paths is the idiomatic
   * Next.js proxy pattern and keeps the matcher fast.
   */
  matcher: ['/((?!_next/static|_next/image|api/|fonts/|.*\\.(?:ico|svg|png|jpg|jpeg|webp|gif|woff2?|mjs|js|css|json|txt|map|pbf)$).*)'],
};
