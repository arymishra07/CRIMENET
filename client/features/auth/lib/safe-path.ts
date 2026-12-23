import { authRoutes } from "./auth-routes";

/** Only a path on this site: the value comes from the address bar. */
export function safePath(asked: string | null): string {
    // "//host" and "/\\host" leave the site, also with a tab or newline in between.
    return asked && /^\/(?![\/\\\t\n\r])/.test(asked) ? asked : authRoutes.dashboard;
}
