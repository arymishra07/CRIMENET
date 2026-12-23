"use client";

import { useId, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { giveCode, type CodeKind } from "../api/second-factor";
import { CheckingBrowser } from "./sign-in-steps";

interface CodeFormProps {
    onAccepted: () => void;
    allowBackup?: boolean;
    /** Where the code goes, when it is not the code of the present authenticator. */
    send?: (kind: CodeKind, code: string, onChecking: (checking: boolean) => void) => Promise<unknown>;
}

export function CodeForm({ onAccepted, allowBackup = true, send = giveCode }: CodeFormProps) {
    const id = useId();
    const [kind, setKind] = useState<CodeKind>("app");
    const [code, setCode] = useState("");
    const [sending, setSending] = useState(false);
    const [checking, setChecking] = useState(false);
    const [error, setError] = useState<string | null>(null);

    async function submit(event: FormEvent) {
        event.preventDefault();
        setSending(true);
        setError(null);
        try {
            await send(kind, code, setChecking);
            onAccepted();
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : "The code could not be checked. Try again.");
        } finally {
            setSending(false);
        }
    }

    return (
        <form onSubmit={(event) => void submit(event)} className="flex flex-col gap-3">
            <Label htmlFor={id}>{kind === "app" ? "6-digit code from your authenticator app" : "Backup code"}</Label>
            <Input
                id={id}
                value={code}
                onChange={(event) => setCode(event.target.value)}
                inputMode={kind === "app" ? "numeric" : "text"}
                autoComplete="one-time-code"
                autoFocus
                required
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-error` : undefined}
                className="font-mono"
            />
            {error && (
                <p id={`${id}-error`} role="alert" className="border-l-2 border-threat pl-3 text-sm">
                    {error}
                </p>
            )}
            {checking && <CheckingBrowser />}
            <Button type="submit" disabled={sending || code.trim() === ""}>
                {sending ? <Spinner /> : null}
                Confirm
            </Button>
            {allowBackup && (
                <Button
                    type="button"
                    variant="link"
                    className="self-start px-0"
                    onClick={() => {
                        setKind(kind === "app" ? "backup" : "app");
                        setCode("");
                        setError(null);
                    }}
                >
                    {kind === "app" ? "Use a backup code instead" : "Use the authenticator app instead"}
                </Button>
            )}
        </form>
    );
}
