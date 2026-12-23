import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Thread, ThreadItem, type ThreadTone } from '@/components/sentinel/core/thread';
import type { DashboardSummary } from '../api/use-dashboard-summary';
import { moment } from './words';

interface Task {
    count: number;
    /** "file could not be read", "files could not be read" */
    words: [one: string, many: string];
    why: string;
    href: string;
    go: string;
    tone: ThreadTone;
}

/** What an officer has to do something about, worst first. A count of nothing is left out. */
export function tasksOf({ files, toDecide, security }: DashboardSummary): Task[] {
    const first = (toDecide ?? []).map(({ dueAt }) => dueAt).sort()[0];
    const alerts = (security?.openAlerts ?? []).reduce((sum, { count }) => sum + count, 0);
    const all: Task[] = [
        { count: alerts, words: ['security alert is open', 'security alerts are open'], why: 'Somebody has to look at each one and close it.', href: '/admin/audit-log', go: 'Open the audit log', tone: 'failed' },
        { count: files?.failed ?? 0, words: ['file could not be read', 'files could not be read'], why: 'Its case says why. What such a file says is missing everywhere else.', href: '/cases', go: 'Go to the cases', tone: 'failed' },
        { count: toDecide?.length ?? 0, words: ['request waits for your decision', 'requests wait for your decision'], why: first ? `The first one by ${moment.format(new Date(first))}.` : '', href: '/approvals', go: 'Decide', tone: 'check' },
        { count: files?.needsReview ?? 0, words: ['file needs your check', 'files need your check'], why: 'Software has read it. A person has to look before it is relied on.', href: '/cases', go: 'Go to the cases', tone: 'check' },
        { count: files?.processing ?? 0, words: ['file is being read', 'files are being read'], why: 'Nothing to do. It appears in its case when it is ready.', href: '/cases', go: 'Go to the cases', tone: 'quiet' },
    ];
    return all.filter(({ count }) => count > 0);
}

export function Waiting({ summary }: { summary: DashboardSummary }) {
    const { cases, files, toDecide, security } = summary;
    if (!cases && !files && !toDecide && !security) return null;
    const tasks = tasksOf(summary);

    return (
        <section aria-labelledby="waiting-title" className="rounded-xl border bg-card">
            <h2 id="waiting-title" className="border-b px-5 py-3.5 text-lg font-semibold leading-[26px]">Waiting for you</h2>
            {tasks.length === 0 ? (
                <p className="px-5 py-6 text-sm text-muted-foreground">Nothing is waiting or has failed.</p>
            ) : (
                <Thread className="px-5 py-2 before:left-[27px]">
                    {tasks.map(({ count, words: [one, many], why, href, go, tone }) => (
                        <ThreadItem key={many} tone={tone} className="border-b last:border-b-0">
                            <Link
                                href={href}
                                className="group -mr-2 flex items-center gap-4 rounded-md py-3.5 pr-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                            >
                                <span className="w-10 shrink-0 text-right text-[26px] font-semibold leading-8 tabular-nums">{count}</span>
                                <span className="min-w-0 flex-1">
                                    <span className="block text-[15px] font-medium leading-[23px]">{count === 1 ? one : many}</span>
                                    {why && <span className="block text-[13px] leading-[18px] text-muted-foreground">{why}</span>}
                                </span>
                                <span className="hidden shrink-0 items-center gap-1 text-sm font-medium text-primary group-hover:underline sm:inline-flex">
                                    {go} <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
                                </span>
                                <ArrowRight className="size-4 shrink-0 text-primary sm:hidden" aria-hidden="true" />
                            </Link>
                        </ThreadItem>
                    ))}
                </Thread>
            )}
        </section>
    );
}
