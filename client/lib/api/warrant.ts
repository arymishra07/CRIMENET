/**
 * The two refusals of `requireWarrantAccess` on the server. They name the resource and the case by
 * internal words, so a screen says it in its own.
 */
export const hasNoWarrant = (error: Error | null) => /^No active warrant/.test(error?.message ?? '');
export const warrantNotChecked = (error: Error | null) => /^Warrant verification unavailable/.test(error?.message ?? '');
export const NOT_CHECKED = 'The warrants could not be checked just now, so nothing was given out. Try again later.';
