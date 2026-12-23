import type { ReactNode } from "react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";

/**
 * One plain screen for "you cannot be here": what happened, what it means and the way out.
 * Used by the 403, 404, two-step and crash pages.
 */
export function StatusPage({ title, body, reference, children, homeLabel = "Go to home" }: {
    title: string;
    body: string;
    /** An identifier support can look up, shown only when there really is one. */
    reference?: string;
    /** Extra actions beside the way home, such as "Try again". */
    children?: ReactNode;
    homeLabel?: string;
}) {
    return (
        <main className="mx-auto flex min-h-[70vh] w-full max-w-xl flex-col justify-center gap-4 px-6 py-12">
            <h1 className="text-2xl font-semibold text-foreground">{title}</h1>
            <p className="text-base leading-relaxed text-muted-foreground">{body}</p>
            {reference ? (
                <p className="text-sm text-muted-foreground">
                    Reference: <span className="font-mono text-foreground">{reference}</span>
                </p>
            ) : null}
            <div className="flex flex-wrap gap-3 pt-2">
                <Link href="/home" className={buttonVariants({ size: "lg" })}>{homeLabel}</Link>
                {children}
            </div>
        </main>
    );
}
