import type { paths } from '@/lib/api/generated-types';

type Answer = paths['/api/me/last-sign-in']['get']['responses'][200]['content']['application/json'];
export type LastSignInEntry = NonNullable<Answer['data']>;

/** The sign-in before the present one, or null at the first. */
export async function getLastSignIn(): Promise<LastSignInEntry | null> {
  const response = await fetch('/api/me/last-sign-in', { cache: 'no-store' });
  if (!response.ok) throw new Error(String(response.status));
  return ((await response.json()) as Answer).data;
}

/** Ends every other session of this account and raises an alert. */
export async function reportNotMe(): Promise<void> {
  const response = await fetch('/api/me/not-me', { method: 'POST' });
  if (!response.ok) throw new Error(String(response.status));
}
