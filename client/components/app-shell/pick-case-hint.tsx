import type { LucideIcon } from 'lucide-react';
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';

/** What a screen shows before a case is chosen: what it will do, and the order of the steps. */
export function PickCaseHint({ icon: Icon, title, steps }: { icon: LucideIcon; title: string; steps: string[] }) {
  return (
    <Empty className="border bg-card/60 py-14">
      <EmptyHeader>
        <EmptyMedia variant="icon" className="size-14 rounded-2xl bg-primary/10 text-primary ring-1 ring-primary/15 [&_svg:not([class*='size-'])]:size-7">
          <Icon />
        </EmptyMedia>
        <EmptyTitle className="text-base font-semibold">{title}</EmptyTitle>
        <EmptyDescription>Start with the case chosen above.</EmptyDescription>
      </EmptyHeader>
      <ol className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-muted-foreground">
        {steps.map((step, index) => (
          <li key={step} className="flex items-center gap-2">
            <span className="flex size-5 items-center justify-center rounded-full bg-muted text-xs font-semibold text-foreground">{index + 1}</span>
            {step}
          </li>
        ))}
      </ol>
    </Empty>
  );
}

/** The framed row that holds a screen's case picker. */
export function CaseBar({ children }: { children: React.ReactNode }) {
  return <div className="max-w-md rounded-xl border bg-card p-3 shadow-sm">{children}</div>;
}
