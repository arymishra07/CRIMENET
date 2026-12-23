import type { MouseEvent } from 'react';
import { AppError } from '@/lib/api/error';
import { askForCode } from '@/lib/api/step-up';
import { withBrowserCheck, type CheckPurpose } from '../lib/browser-check';

export interface SecondFactorStatus {
  /** This account may not go on without a code. */
  required: boolean;
  enrolled: boolean;
  /** A code was given in this sign-in. */
  verified: boolean;
  /** ...and in the last few minutes. */
  fresh: boolean;
}

export interface SecondFactorSetup {
  totpURI: string;
  /** The same address as a picture. */
  qr: string;
  backupCodes: string[];
}

export interface AuthenticatorAge {
  /** Not known for one that was there before this was recorded. */
  setUpAt: string | null;
  setUpBefore: string | null;
  dueAt: string;
  state: 'ok' | 'due_soon' | 'overdue' | 'demanded';
}

export interface OwnAuthenticator extends AuthenticatorAge {
  /** Nothing else opens in this sign-in until it is replaced. */
  mustReplace: boolean;
}

export interface AuthenticatorChange {
  changeId: string;
  totpURI: string;
  qr: string;
}

/** With `check`, the browser first solves the task the server asks for. */
async function call<T>(path: string, body?: object, check?: { purpose: CheckPurpose; onChecking?: (checking: boolean) => void }): Promise<T> {
  const send = (headers: Record<string, string> = {}) => fetch(`/api/auth${path}`, body
    ? { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }
    : { cache: 'no-store' });
  const res = check ? await withBrowserCheck(check.purpose, send, check.onChecking) : await send();
  const answer = await res.json().catch(() => null);
  if (!res.ok) throw new AppError(answer?.message ?? 'The server did not answer as expected. Try again.', res.status);
  return answer as T;
}

export const getSecondFactorStatus = () => call<SecondFactorStatus>('/second-factor/status');
export const setUpSecondFactor = () => call<SecondFactorSetup>('/two-factor/enable', {});
export const removeSecondFactor = () => call<unknown>('/two-factor/disable', {});
export const newBackupCodes = async () =>
  (await call<{ backupCodes: string[] }>('/two-factor/generate-backup-codes', {})).backupCodes;

/** null for an account without one. */
export const getOwnAuthenticator = () => call<OwnAuthenticator | null>('/second-factor/authenticator');
export const startAuthenticatorChange = () => call<AuthenticatorChange>('/second-factor/replace/start', {});
/** Answers with the new backup codes. The old authenticator works until this succeeds. */
export const confirmAuthenticatorChange = async (changeId: string, typed: string, onChecking?: (checking: boolean) => void) =>
  (await call<{ backupCodes: string[] }>('/second-factor/replace/confirm', { changeId, code: typed.replace(/\s/g, '') }, { purpose: 'code', onChecking })).backupCodes;

export type CodeKind = 'app' | 'backup';

/** People type the code the way the app shows it, with a space in the middle. */
export const giveCode = (kind: CodeKind, typed: string, onChecking?: (checking: boolean) => void) =>
  call<unknown>(
    kind === 'app' ? '/two-factor/verify-totp' : '/two-factor/verify-backup-code',
    { code: typed.replace(/\s/g, '') },
    { purpose: kind === 'app' ? 'code' : 'backup-code', onChecking },
  );

/** For a link to a file the server gives out only after a recent code. */
export async function downloadWithCode(event: MouseEvent<HTMLAnchorElement>): Promise<void> {
  event.preventDefault();
  const { href } = event.currentTarget;
  // The server decides in any case; this only avoids opening its refusal as a page.
  const status = await getSecondFactorStatus().catch(() => null);
  if (status?.required && !status.fresh) askForCode();
  else window.location.assign(href);
}
