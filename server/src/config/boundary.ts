/**
 * Which hosts count as inside the agency's network (pure, no side effects).
 *
 * Only this computer and the hosts named in IN_BOUNDARY_HOSTS. A private address or a name without a dot is
 * not enough: a tunnel or a proxy to another company looks exactly the same.
 */
import { isIP } from 'node:net';

const THIS_COMPUTER = ['localhost', '127.0.0.1', '::1'];

const plain = (host: string) => host.trim().toLowerCase().replace(/^\[(.*)\]$/, '$1');

export const hostList = (value: string | undefined): string[] => (value ?? '').split(',').map(plain).filter(Boolean);

/** A name with a dot also covers the names below it; an address or a bare name covers only itself. */
export function isInBoundary(host: string, approved: string | undefined): boolean {
  const asked = plain(host);
  if (THIS_COMPUTER.includes(asked)) return true;
  return hostList(approved).some(
    (name) => asked === name || (name.includes('.') && !isIP(name) && asked.endsWith(`.${name}`)),
  );
}

/** True when every entry is a host and nothing else: no scheme, port, path or `*`. */
export function isHostList(value: string): boolean {
  return hostList(value).every((name) => isIP(name) !== 0 || /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/.test(name));
}

/** The host of an address; empty, so never approved, when there is none to read. */
export function hostOf(address: string): string {
  try {
    return new URL(address).hostname;
  } catch {
    return '';
  }
}
