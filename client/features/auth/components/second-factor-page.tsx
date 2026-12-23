"use client";

import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { formatIST } from "@/features/cases/lib/format";
import {
    confirmAuthenticatorChange, getOwnAuthenticator, getSecondFactorStatus, newBackupCodes, removeSecondFactor, setUpSecondFactor,
    startAuthenticatorChange, type AuthenticatorChange, type CodeKind, type OwnAuthenticator, type SecondFactorSetup, type SecondFactorStatus,
} from "../api/second-factor";
import { safePath } from "../lib/safe-path";
import { CodeForm } from "./code-form";
import { SignInSteps } from "./sign-in-steps";
import { SignOutButton } from "./sign-out-button";

function BackupCodes({ codes, changed, onSaved }: { codes: string[]; changed: boolean; onSaved: () => void }) {
    return (
        <section className="flex flex-col gap-4">
            {changed && (
                <p role="status" className="text-sm">
                    Your new authenticator is in use. The old one and your old backup codes no longer work, and your other
                    devices are signed out. You can delete the old CrimeNet entry from your app.
                </p>
            )}
            <p className="text-sm">
                Keep these backup codes somewhere safe, away from your phone. Each one works once, if you cannot use
                the app. They are not shown again.
            </p>
            <ul className="grid grid-cols-2 gap-2 rounded-lg border p-4 font-mono text-sm">
                {codes.map((code) => <li key={code}>{code}</li>)}
            </ul>
            <Button onClick={onSaved}>I have saved these codes</Button>
        </section>
    );
}

function Scan({ setup, onAccepted, send }: {
    setup: Pick<SecondFactorSetup, "totpURI" | "qr">;
    onAccepted: () => void;
    send?: (kind: CodeKind, code: string, onChecking: (checking: boolean) => void) => Promise<unknown>;
}) {
    return (
        <section className="flex flex-col gap-4">
            <p className="text-sm">Scan this with an authenticator app, then enter the code it shows.</p>
            {/* A data address made by our server; there is nothing for the image optimiser to do. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={setup.qr} alt="QR code for your authenticator app" className="size-48 self-center rounded-lg bg-white p-2" />
            <p className="text-sm text-muted-foreground">
                If you cannot scan it, type this key into the app:{" "}
                <span className="font-mono break-all text-foreground">{new URL(setup.totpURI).searchParams.get("secret")}</span>
            </p>
            <CodeForm onAccepted={onAccepted} allowBackup={false} send={send} />
        </section>
    );
}

function Age({ authenticator }: { authenticator: OwnAuthenticator }) {
    const { setUpAt, setUpBefore, dueAt, state } = authenticator;
    return (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Set up</dt>
            <dd>{setUpAt ? formatIST(setUpAt) : `Before ${formatIST(setUpBefore)}`}</dd>
            <dt className="text-muted-foreground">Change by</dt>
            <dd>{state === "demanded" ? "Your next sign-in: a new one was asked for" : `${formatIST(dueAt)}${state === "overdue" ? " (overdue)" : ""}`}</dd>
        </dl>
    );
}

const CHANGE_FIRST =
    "Your authenticator has to be changed before you go on. Nothing is lost: the old one works until the new one is confirmed.";

/** The age is told only after a code, and the page works without it. */
async function load() {
    const status = await getSecondFactorStatus();
    const authenticator = status.enrolled && status.verified ? await getOwnAuthenticator().catch(() => null) : null;
    return { status, authenticator };
}

export function SecondFactorPage() {
    const asked = useSearchParams().get("callbackUrl");
    const [status, setStatus] = useState<SecondFactorStatus | null>(null);
    const [setup, setSetup] = useState<SecondFactorSetup | null>(null);
    const [codes, setCodes] = useState<string[] | null>(null);
    const [authenticator, setAuthenticator] = useState<OwnAuthenticator | null>(null);
    const [change, setChange] = useState<AuthenticatorChange | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // Full navigation, so that every page asks the server again.
    const leave = () => window.location.assign(safePath(asked));

    const run = useCallback(async (action: () => Promise<void>) => {
        setBusy(true);
        setError(null);
        try {
            await action();
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "That did not work. Try again.");
        } finally {
            setBusy(false);
        }
    }, []);
    const reload = useCallback(() => run(async () => {
        const now = await load();
        setAuthenticator(now.authenticator);
        setStatus(now.status);
    }), [run]);

    /** After a code of the present authenticator: on to the page that was asked for, unless it has to be changed first. */
    async function accepted(stay: boolean) {
        const own = await getOwnAuthenticator().catch(() => null);
        if (stay || own?.mustReplace) await reload();
        else leave();
    }

    useEffect(() => {
        let cancelled = false;
        load()
            .then((now) => {
                if (cancelled) return;
                setAuthenticator(now.authenticator);
                setStatus(now.status);
            })
            .catch((failure: Error) => { if (!cancelled) setError(failure.message); });
        return () => { cancelled = true; };
    }, []);

    function body() {
        if (codes) {
            return <BackupCodes codes={codes} changed={change !== null} onSaved={leave} />;
        }
        if (change) {
            return (
                <>
                    <p className="text-sm text-muted-foreground">
                        Add this as a new entry and keep the old one. The old one works until you confirm the new one here.
                    </p>
                    <Scan
                        setup={change}
                        send={async (_kind, code, onChecking) => setCodes(await confirmAuthenticatorChange(change.changeId, code, onChecking))}
                        onAccepted={() => {}}
                    />
                    <Button variant="outline" onClick={() => setChange(null)}>Stop and keep the old one</Button>
                </>
            );
        }
        if (setup) {
            return <Scan setup={setup} onAccepted={() => { setCodes(setup.backupCodes); setSetup(null); }} />;
        }
        if (!status) {
            return error
                ? <Button variant="outline" disabled={busy} onClick={() => void reload()}>Try again</Button>
                : <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner /> Checking your account…</p>;
        }
        if (!status.enrolled) {
            return (
                <>
                    <p className="text-sm text-muted-foreground">
                        {status.required
                            ? "Your agency asks for a code from an authenticator app at every sign-in. Set it up to go on."
                            : "It is off for your account. Once it is on, every sign-in asks for a code from an authenticator app."}
                    </p>
                    <Button disabled={busy} onClick={() => void run(async () => setSetup(await setUpSecondFactor()))}>
                        {busy ? <Spinner /> : null}
                        Set up an authenticator app
                    </Button>
                </>
            );
        }
        if (!status.fresh) {
            return (
                <>
                    {authenticator?.mustReplace && <p className="text-sm">{CHANGE_FIRST}</p>}
                    <CodeForm onAccepted={() => void accepted(status.verified && !asked)} />
                </>
            );
        }
        const changeButton = (
            <Button
                variant={authenticator?.mustReplace ? "default" : "outline"}
                disabled={busy}
                onClick={() => void run(async () => setChange(await startAuthenticatorChange()))}
            >
                {busy ? <Spinner /> : null}
                Change authenticator
            </Button>
        );
        if (authenticator?.mustReplace) {
            return (
                <>
                    <p className="text-sm">{CHANGE_FIRST}</p>
                    <Age authenticator={authenticator} />
                    {changeButton}
                </>
            );
        }
        return (
            <>
                <p className="text-sm text-muted-foreground">It is on, and you have confirmed it is you.</p>
                {authenticator && <Age authenticator={authenticator} />}
                <Button onClick={leave}>Continue</Button>
                {changeButton}
                <Button variant="outline" disabled={busy} onClick={() => void run(async () => setCodes(await newBackupCodes()))}>
                    New backup codes
                </Button>
                <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                        if (!window.confirm("Remove your authenticator app? Your other devices are signed out at once.")) return;
                        void run(async () => {
                            await removeSecondFactor();
                            setAuthenticator(null);
                            setStatus(await getSecondFactorStatus());
                        });
                    }}
                >
                    Remove this authenticator
                </Button>
            </>
        );
    }

    return (
        <main className="mx-auto flex min-h-svh w-full max-w-sm flex-col justify-center gap-6 px-6 py-10">
            <header className="space-y-2">
                <p className="text-sm font-semibold text-primary">CrimeNet</p>
                {status?.required && !status.verified && <SignInSteps now={2} />}
                <h1 className="text-2xl font-semibold">Two-step verification</h1>
            </header>
            {error && <p role="alert" className="border-l-2 border-threat pl-3 text-sm">{error}</p>}
            {body()}
            <footer className="flex flex-col gap-3 border-t pt-4 text-sm text-muted-foreground">
                <p>
                    Phone lost or new? Use a backup code here, then change your authenticator. Backup codes gone too? Go to
                    an administrator, who checks that it is you and resets it.
                </p>
                <SignOutButton />
            </footer>
        </main>
    );
}
