import type { NextFunction, Request, Response } from "express";
import { fromNodeHeaders } from "better-auth/node";
import { auth } from "../lib/auth.js";
import type { Session } from "../lib/session.js";
import { allowUser } from "./perimeter.middleware.js";
import { endSession } from "../auth/end-session.js";
import { sessionEnd, signInStillNeeds } from "../auth/session-rules.js";

declare module "express-serve-static-core" {
    interface Request {
        session: Session;
    }
}

/** For a connection that stays open: would the request that opened it still be let in? */
export async function stillSignedIn(req: Request): Promise<boolean> {
    const current = await auth.api.getSession({ headers: fromNodeHeaders(req.headers) });
    if (!current || sessionEnd(current.session, current.user)) return false;
    return !signInStillNeeds(current.session, current.user);
}

export async function requireAuth(
    req: Request,
    res: Response,
    next: NextFunction,
): Promise<void> {
    const session = await auth.api.getSession({
        headers: fromNodeHeaders(req.headers),
    });

    if (!session?.user) {
        res.status(401).json({ error: "Unauthorized" });
        return;
    }

    // Several routers share a prefix and each asks this; the officer sent one request.
    const counted = req.session !== undefined;
    req.session = session;
    if (!counted && !(await allowUser(session.user.id, res))) return;

    // A request is not activity: open pages poll. Only POST /api/me/activity moves the idle clock.
    const end = sessionEnd(session.session, session.user);
    if (end) {
        await endSession(session.session.id, session.user.id, end.error);
        res.status(401).json(end);
        return;
    }

    // Not written down as a refusal: every sign-in passes through here before its code is given.
    // Codes, right and wrong, are recorded by the second-factor plugin.
    const missing = signInStillNeeds(session.session, session.user);
    if (missing) {
        res.status(403).json(missing);
        return;
    }

    next();
}
