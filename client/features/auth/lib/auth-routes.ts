export const authRoutes = {
    login: "/login",
    dashboard: "/home",
    home: "/",
} as const;

/** Everything else needs a session: a new page is protected without anyone listing it. */
export const publicRoutes = [authRoutes.home, authRoutes.login] as const;

export const unauthenticatedRoutes = [authRoutes.login] as const;

export function isProtectedRoute(pathname: string) {
    return !publicRoutes.some((route) => pathname === route);
}

export function isUnauthenticatedRoute(pathname: string) {
    return unauthenticatedRoutes.some(
        (route) => pathname === route || pathname.startsWith(`${route}/`),
    );
}
