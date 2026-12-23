import { useMemo, useSyncExternalStore } from 'react';

/**
 * `next/navigation` with a real address behind it: Next tells its hooks when a screen changes the
 * address through the history of the browser, and so does this. Use it as
 * `vi.mock('next/navigation', () => import('../../helpers/address'))`.
 */
const listeners = new Set<() => void>();
const replace = window.history.replaceState.bind(window.history);
window.history.replaceState = (...args: Parameters<History['replaceState']>) => {
  replace(...args);
  for (const tell of listeners) tell();
};
const listen = (tell: () => void) => {
  listeners.add(tell);
  return () => listeners.delete(tell);
};

export function useSearchParams() {
  const query = useSyncExternalStore(listen, () => window.location.search);
  return useMemo(() => new URLSearchParams(query), [query]);
}
export const usePathname = () => window.location.pathname;
export const useRouter = () => ({ push: () => {}, replace: () => {} });
/** Starts a test at an address. */
export const goTo = (address: string) => window.history.replaceState(null, '', address);
