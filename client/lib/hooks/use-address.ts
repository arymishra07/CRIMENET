import { useSearchParams } from 'next/navigation';

/**
 * What was chosen on a screen, kept in its address: reload, "back" and a link from the case bring it
 * back. An empty value leaves the address.
 */
export function useAddress() {
  const chosen = useSearchParams();
  const choose = (changes: Record<string, string | null | undefined>) => {
    const next = new URLSearchParams(window.location.search);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    const query = next.toString();
    window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
  };
  const get = (key: string) => chosen.get(key) ?? '';
  return { get, choose };
}
