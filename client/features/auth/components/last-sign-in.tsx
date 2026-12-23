"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { formatIST } from "@/features/cases/lib/format";
import { getLastSignIn, reportNotMe, type LastSignInEntry } from "../api/last-sign-in";

const SEEN = "crimenet-last-sign-in";
/** Private windows may refuse to keep anything; the line is then shown again. */
function seen(): string | null {
    try {
        return localStorage.getItem(SEEN);
    } catch {
        return null;
    }
}
function remember(id: string) {
    try {
        localStorage.setItem(SEEN, id);
    } catch {
        /* nothing to do */
    }
}

/** The sign-in before this one, until its owner has said whether it was them. */
export function LastSignIn() {
    const [entry, setEntry] = useState<LastSignInEntry | null>(null);
    const [state, setState] = useState<"asking" | "sending" | "failed" | "ended">("asking");

    useEffect(() => {
        let cancelled = false;
        // Only a notice: the page works without it.
        getLastSignIn()
            .then((last) => { if (!cancelled && last && last.id !== seen()) setEntry(last); })
            .catch(() => {});
        return () => { cancelled = true; };
    }, []);

    if (!entry) return null;

    if (state === "ended") {
        return (
            <p role="alert" className="border-b border-l-2 border-l-threat px-4 py-2 text-sm">
                Your other sign-ins have been ended, and it is in the security alerts and your station&apos;s log. Now tell
                your supervisor, change the password of your Google or agency account, and{" "}
                <Link href="/mfa" className="font-medium underline underline-offset-4">change your authenticator app</Link>.
            </p>
        );
    }

    async function notMe() {
        setState("sending");
        try {
            await reportNotMe();
            remember(entry!.id);
            setState("ended");
        } catch {
            setState("failed");
        }
    }

    return (
        <section aria-label="Last sign-in" className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-2 text-sm text-muted-foreground">
            <p>
                Last sign-in: {formatIST(entry.at)}
                {entry.address ? ` from ${entry.address}` : ""}
            </p>
            <Button size="sm" variant="outline" disabled={state === "sending"} onClick={() => { remember(entry.id); setEntry(null); }}>
                This was me
            </Button>
            <Button size="sm" variant="outline" disabled={state === "sending"} onClick={() => void notMe()}>
                This was not me
            </Button>
            {state === "failed" && <p role="alert" className="text-foreground">That did not work. Try again, or tell your administrator.</p>}
        </section>
    );
}
