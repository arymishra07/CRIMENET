/**
 * Send this header when the caller renders a refusal itself. The API client then
 * leaves the user on the page instead of redirecting to /forbidden.
 */
export const INLINE_ERRORS_HEADER = 'x-inline-errors';

export const INLINE_ERRORS = { [INLINE_ERRORS_HEADER]: '1' };
