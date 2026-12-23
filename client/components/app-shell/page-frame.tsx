import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';

/** The heading and width every top-level screen shares: an icon tile, the title, one plain sentence. */
export function PageFrame({ title, description, icon: Icon, actions, children }: {
  title: string;
  description: string;
  icon?: LucideIcon;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto w-full max-w-6xl space-y-6 p-4 md:p-8">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b pb-5">
        <div className="flex items-start gap-3.5">
          {Icon ? (
            <span aria-hidden="true" className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary ring-1 ring-primary/15">
              <Icon className="size-5" />
            </span>
          ) : null}
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">{title}</h1>
            <p className="mt-0.5 max-w-[70ch] text-sm text-muted-foreground">{description}</p>
          </div>
        </div>
        {actions}
      </header>
      {children}
    </div>
  );
}
