"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { formatIST } from "@/features/cases/lib/format";
import { getOwnAuthenticator, type OwnAuthenticator } from "../api/second-factor";

function words({ state, dueAt }: OwnAuthenticator): string | null {
    if (state === "due_soon") return `Your authenticator app has to be changed by ${formatIST(dueAt)}.`;
    if (state === "overdue") return "Your authenticator app is due for a change. You will be asked at your next sign-in.";
    if (state === "demanded") return "You have been asked for a new authenticator app. You will need it at your next sign-in.";
    return null;
}

/** One quiet line. It never stops the work that is open. */
export function AuthenticatorReminder() {
    const [text, setText] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        // Only a reminder: when it cannot be read, the sign-in still asks.
        getOwnAuthenticator()
            .then((own) => { if (!cancelled && own) setText(words(own)); })
            .catch(() => {});
        return () => { cancelled = true; };
    }, []);

    if (!text) return null;
    return (
        <p role="status" className="border-b px-4 py-2 text-sm text-muted-foreground">
            {text}{" "}
            <Link href="/mfa" className="font-medium text-foreground underline underline-offset-4">Change it now</Link>
        </p>
    );
}
