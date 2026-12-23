"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { signIn } from "../lib/auth-client";
import { authRoutes } from "../lib/auth-routes";
import { safePath } from "../lib/safe-path";
import { withBrowserCheck } from "../lib/browser-check";
import { DevLoginPanel } from "./dev-login-panel";
import { CheckingBrowser, SignInSteps } from "./sign-in-steps";

function GoogleIcon({ className }: { className?: string }) {
    return (
        <svg
            viewBox="0 0 24 24"
            aria-hidden="true"
            className={cn("size-4", className)}
        >
            <path
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                fill="#4285F4"
            />
            <path
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                fill="#34A853"
            />
            <path
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                fill="#FBBC05"
            />
            <path
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                fill="#EA4335"
            />
        </svg>
    );
}

const NOT_SIGNED_IN = "Sign-in did not work. Try again.";

/** Why the server sent a sign-in back here. Only these texts are shown: anyone can write a link. */
const REFUSED: Record<string, string> = {
    account_suspended: "This account is suspended. Ask your administrator.",
    access_removed: "Access for this account has been taken away. Ask your administrator.",
    not_invited: "There is no invitation for this account. Ask your administrator to invite this email address.",
    invite_expired: "The invitation has expired. Ask your administrator to send it again.",
    invite_used: "This invitation has already been used. Ask your administrator.",
    email_domain: "Email addresses from this domain cannot sign in here.",
    sample_account_off: "Sample accounts are switched off on this installation.",
    access_denied: "The sign-in was cancelled.",
};

type Provider = "google" | "oidc";
interface Methods {
    google?: boolean;
    oidc?: boolean;
    /** Where the agency's own page is. */
    address?: string;
}

/** Offers only what has been set up: a button that cannot work is worse than none. */
function useSignInMethods(): Methods | "checking" | "unreachable" {
    const [state, setState] = useState<Methods | "checking" | "unreachable">("checking");

    useEffect(() => {
        let cancelled = false;
        fetch("/api/auth/sign-in-methods")
            .then((res) => (res.ok ? res.json() : Promise.reject(new Error(String(res.status)))))
            .then((body: Methods) => {
                if (!cancelled) setState(body);
            })
            .catch(() => {
                if (!cancelled) setState("unreachable");
            });
        return () => {
            cancelled = true;
        };
    }, []);

    return state;
}

export function LoginForm({ className, ...props }: React.ComponentProps<"div">) {
    const searchParams = useSearchParams();
    const methods = useSignInMethods();
    const ways: Methods = typeof methods === "string" ? {} : methods;
    // Someone who copies this page can leave the warning out. It helps against a wrong or old link.
    const elsewhere = ways.address && ways.address !== window.location.origin ? ways.address : null;
    const [busy, setBusy] = useState<Provider | null>(null);
    const [checking, setChecking] = useState(false);
    const refused = searchParams.get("error");
    const [error, setError] = useState<string | null>(refused ? (REFUSED[refused] ?? NOT_SIGNED_IN) : null);

    const callbackUrl = safePath(searchParams.get("callbackUrl"));
    const sessionEnded = searchParams.has("expired");

    async function start(provider: Provider) {
        setBusy(provider);
        setError(null);
        try {
            const { data, error } = await withBrowserCheck("sign-in", async (headers) => {
                const answer = await signIn.social({ provider, callbackURL: callbackUrl, errorCallbackURL: authRoutes.login }, { headers });
                return { ...answer, status: answer.error?.status ?? 200 };
            }, setChecking);
            if (data?.url && data.redirect) {
                window.location.href = data.url;
                return;
            }
            if (error) setError(error.message ?? NOT_SIGNED_IN);
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : NOT_SIGNED_IN);
        }
        setBusy(null);
    }

    return (
        <div className={cn("flex flex-col gap-6", className)} {...props}>
            <header className="space-y-2">
                <Link href="/" className="text-sm font-semibold text-primary">
                    CrimeNet
                </Link>
                <SignInSteps now={1} />
                <h1 className="text-2xl font-semibold">Sign in</h1>
                <p className="text-sm text-muted-foreground">
                    Access is by invitation. Your role and your case assignments decide what you can open.
                </p>
            </header>

            {sessionEnded && (
                <p role="status" className="border-l-2 border-attention pl-3 text-sm">
                    Your session ended. Sign in again to carry on.
                </p>
            )}
            {elsewhere && (
                <p role="alert" className="border-l-2 border-threat pl-3 text-sm">
                    This is not the usual address of this page. Your agency&apos;s page is at{" "}
                    <span className="font-medium break-all">{elsewhere}</span>. Type that address yourself, and do not sign in here.
                </p>
            )}
            {methods === "checking" && (
                <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Spinner /> Checking how you can sign in…
                </p>
            )}
            {ways.oidc && (
                <Button type="button" className="w-full" disabled={busy !== null} onClick={() => void start("oidc")}>
                    {busy === "oidc" ? <Spinner /> : null}
                    Continue with your agency account
                </Button>
            )}
            {ways.google && (
                <Button type="button" className="w-full" disabled={busy !== null} onClick={() => void start("google")}>
                    {busy === "google" ? <Spinner /> : <GoogleIcon className="rounded-sm bg-white p-px" />}
                    Continue with Google
                </Button>
            )}
            {checking && <CheckingBrowser />}
            {typeof methods !== "string" && !ways.google && !ways.oidc && (
                <p className="border-l-2 border-attention pl-3 text-sm">
                    Sign-in is not set up on this installation. Whoever runs it has to add the agency&apos;s identity
                    provider or a Google client.
                </p>
            )}
            {methods === "unreachable" && (
                <p role="alert" className="border-l-2 border-threat pl-3 text-sm">
                    The server could not be reached. Reload the page to try again.
                </p>
            )}
            {error && (
                <p role="alert" className="border-l-2 border-threat pl-3 text-sm">
                    {error}
                </p>
            )}

            <p className="text-sm text-muted-foreground">
                Next you give a code from your authenticator app. If your phone is lost, use a backup code there.
            </p>

            {/* Full navigation so the server sees the new session cookie. */}
            <DevLoginPanel onSignedIn={() => window.location.assign(callbackUrl)} />
        </div>
    );
}
