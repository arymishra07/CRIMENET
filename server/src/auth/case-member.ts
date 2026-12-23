/** Who works on a case. An UPLOAD_ONLY assignment lets files be handed in; it makes nobody a member. */
export const runs = () => ({ revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] });

/** The assignments that make this account a member of a case. */
export const memberOf = (userId: string) => ({ userId, role: { not: 'UPLOAD_ONLY' as const }, ...runs() });
