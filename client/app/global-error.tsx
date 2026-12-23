'use client';

import { useEffect } from 'react';
import './globals.css';

/** Replaces the root layout when the layout itself fails, so it brings its own document. */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        console.error('Application error:', error.name, error.digest);
    }, [error]);

    return (
        <html lang="en">
            <body className="bg-background text-foreground">
                <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-4 px-6">
                    <h1 className="text-2xl font-semibold">CrimeNet could not load</h1>
                    <p className="text-base text-muted-foreground">
                        Your records are unaffected. Try again, and if it keeps happening tell your administrator.
                    </p>
                    {error.digest ? <p className="font-mono text-sm">Reference: {error.digest}</p> : null}
                    <div>
                        <button type="button" onClick={() => reset()} className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground">
                            Try again
                        </button>
                    </div>
                </main>
            </body>
        </html>
    );
}
