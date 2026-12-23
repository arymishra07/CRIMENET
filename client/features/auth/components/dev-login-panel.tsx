"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { withBrowserCheck } from "../lib/browser-check";
import { CheckingBrowser } from "./sign-in-steps";

interface DevAccount {
    role: string;
    name: string;
}

/** Sample accounts for a local stack. The server answers 404 unless AUTH_DEV_LOGIN is on. */
export function DevLoginPanel({ onSignedIn }: { onSignedIn: () => void }) {
    const [accounts, setAccounts] = useState<DevAccount[]>([]);
    const [busy, setBusy] = useState<string | null>(null);
    const [checking, setChecking] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;
        fetch("/api/auth/dev/accounts")
            .then((res) => (res.ok ? res.json() : null))
            .then((body: { accounts?: DevAccount[] } | null) => {
                if (!cancelled) setAccounts(body?.accounts ?? []);
            })
            .catch(() => undefined); // no panel is the right answer when the API is unreachable
        return () => {
            cancelled = true;
        };
    }, []);

    async function signIn(role: string) {
        setBusy(role);
        setError(null);
        try {
            const res = await withBrowserCheck("sample-sign-in", (headers) => fetch("/api/auth/dev/sign-in", {
                method: "POST",
                headers: { "content-type": "application/json", ...headers },
                body: JSON.stringify({ role }),
            }), setChecking);
            if (res.ok) return onSignedIn();
            const body = (await res.json().catch(() => null)) as { message?: string } | null;
            setError(body?.message ?? `Sign-in failed (${res.status}).`);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "The server could not be reached.");
        }
        setBusy(null);
    }

    if (accounts.length === 0) return null;

    return (
        <section aria-label="Sample accounts" className="flex flex-col gap-3 border-t pt-4">
            <h2 className="text-sm font-medium">Sample accounts (local use only)</h2>
            <div className="grid grid-cols-2 gap-2">
                {accounts.map((account) => (
                    <Button
                        key={account.role}
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={busy !== null}
                        onClick={() => void signIn(account.role)}
                    >
                        {account.name}
                    </Button>
                ))}
            </div>
            {checking && <CheckingBrowser />}
            {error ? (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            ) : null}
        </section>
    );
}
