/**
 * Where the browser may connect. A map file on somebody else's server would tell them which places an
 * officer looks at, so only this site and the hosts named in NEXT_PUBLIC_IN_BOUNDARY_HOSTS are used.
 */
const HERE = 'http://this-site.invalid';

/** The map file's address, or undefined when it is on a host nobody approved. */
export function approvedTilesUrl(tilesUrl: string | undefined, approvedHosts: string | undefined): string | undefined {
  const address = tilesUrl?.trim();
  if (!address) return undefined;
  const approved = (approvedHosts ?? '').split(',').map((host) => host.trim().toLowerCase()).filter(Boolean);
  try {
    const url = new URL(address.replace(/^pmtiles:\/\//, ''), HERE);
    return url.origin === HERE || approved.includes(url.hostname) ? address : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The rule the browser enforces on every page: no picture, font, script or request from any other host.
 * It limits where data can go. It is no protection against a script injected into the page itself.
 */
export function contentPolicy(tilesUrl: string | undefined, approvedHosts: string | undefined): string {
  const tiles = approvedTilesUrl(tilesUrl, approvedHosts)?.replace(/^pmtiles:\/\//, '');
  const origin = tiles && new URL(tiles, HERE).origin;
  const connect = ["'self'", 'data:', 'blob:', ...(origin && origin !== HERE ? [origin] : [])];
  return [
    "default-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:",
    `connect-src ${connect.join(' ')}`,
    "form-action 'self'",
  ].join('; ');
}
