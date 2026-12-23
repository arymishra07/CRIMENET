'use client';

import { useEffect } from 'react';
import { StatusPage } from '@/components/status/status-page';
import { Button } from '@/components/ui/button';

export default function ErrorBoundary({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
    useEffect(() => {
        // Name and digest only: a message can carry case data.
        console.error('Application error:', error.name, error.digest);
    }, [error]);

    return (
        <StatusPage
            title="This screen stopped working"
            body="Your records are unaffected. Try again, and if it keeps happening tell your administrator."
            reference={error.digest}
        >
            <Button variant="outline" size="lg" onClick={() => reset()}>Try again</Button>
        </StatusPage>
    );
}
