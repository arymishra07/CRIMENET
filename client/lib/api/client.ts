import createClient from 'openapi-fetch';
import type { paths } from './generated-types.js';
import { INLINE_ERRORS_HEADER } from './inline-errors';
import { askIfCodeNeeded } from './step-up';

const _apiClient = createClient<paths>({ baseUrl: '/' });

_apiClient.use({
  async onResponse({ request, response }) {
    if (!response.ok) {
      if (response.status === 401) {
        if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
          // The cookie may still be there after the session has ended. `expired` lets the sign-in
          // page open with it; without that the proxy sends the user straight back, over and over.
          const from = encodeURIComponent(window.location.pathname);
          window.location.href = `/login?expired=1&callbackUrl=${from}`;
        }
      } else if (response.status === 403) {
        const inline = request.headers.has(INLINE_ERRORS_HEADER);
        try {
          const data = await response.clone().json();
          if (data?.error === 'MFA_REQUIRED' || data?.error === 'NEW_AUTHENTICATOR_REQUIRED') {
            if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/mfa')) {
              const from = encodeURIComponent(window.location.pathname + window.location.search);
              window.location.href = `/mfa?callbackUrl=${from}`;
            }
          } else if (!askIfCodeNeeded(data)) {
            if (!inline && typeof window !== 'undefined' && !window.location.pathname.startsWith('/forbidden')) {
              window.location.href = '/forbidden';
            }
          }
        } catch {
          if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/forbidden')) {
            window.location.href = '/forbidden';
          }
        }
      }
      
      const reqId = response.headers.get('x-request-id');
      if (reqId) {
        console.error(`API Error [${reqId}]:`, response.statusText);
      }
    }
    return response;
  }
});

// Bypass TS 'never' type errors
export const apiClient = _apiClient as any;

/** Same client with the generated path types, for calls the OpenAPI spec describes. */
export const typedApiClient = _apiClient;
