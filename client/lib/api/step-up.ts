/**
 * Some actions need a code given in the last few minutes. The server refuses them with
 * STEP_UP_REQUIRED; the frame around the page listens for this event and asks for the code.
 */
export const FRESH_CODE_EVENT = 'crimenet:fresh-code';

export function askForCode() {
  window.dispatchEvent(new Event(FRESH_CODE_EVENT));
}

/** For callers that use fetch and not the API client. True when the refusal was about the code. */
export function askIfCodeNeeded(body: unknown): boolean {
  if ((body as { error?: unknown } | null)?.error !== 'STEP_UP_REQUIRED') return false;
  askForCode();
  return true;
}
