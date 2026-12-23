import React from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';

export function LoadingState({ label }: { label: string }) {
  return (
    <div role="status" className="flex items-center justify-center gap-2 p-8 text-sm text-foreground/60">
      <Loader2 className="w-4 h-4 animate-spin" /> {label}
    </div>
  );
}

export function ErrorState({ title, message, onRetry }: { title: string; message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center gap-2 rounded-xl border border-threat/40 bg-threat/5 p-8 text-center">
      <AlertTriangle className="w-6 h-6 text-threat" />
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      <p className="text-sm text-foreground/70">{message}</p>
      <button type="button" onClick={onRetry} className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground">
        Try again
      </button>
    </div>
  );
}
