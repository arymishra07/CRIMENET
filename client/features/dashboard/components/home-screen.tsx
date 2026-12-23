import Link from 'next/link';
import { ChevronRight, FolderPlus, IndianRupee, Network, PhoneCall, ShieldCheck, Users, type LucideIcon } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { roleName } from '@/lib/roles';
import type { DashboardSummary } from '../api/use-dashboard-summary';
import { Waiting } from './waiting';
import { date, inWords, moment } from './words';

type Cases = NonNullable<DashboardSummary['cases']>;

function Section({ title, action, children }: { title: string; action?: { href: string; label: string }; children: React.ReactNode }) {
    return (
        <section className="space-y-2">
            <div className="flex items-baseline justify-between gap-3 border-b pb-2">
                <h2 className="text-lg font-semibold leading-[26px]">{title}</h2>
                {action ? <Link href={action.href} className="text-sm font-medium text-primary hover:underline">{action.label}</Link> : null}
            </div>
            {children}
        </section>
    );
}

function Figures({ rows }: { rows: Array<[string, number]> }) {
    return (
        <dl className="divide-y text-sm">
            {rows.map(([label, value]) => (
                <div key={label} className="flex justify-between gap-4 py-2">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-semibold tabular-nums">{value}</dd>
                </div>
            ))}
        </dl>
    );
}

const quiet = 'py-2 text-sm text-muted-foreground';
const filesOf = ({ files, firs }: Cases['items'][number]) => `${files === 1 ? '1 file' : `${files} files`}${firs ? `, ${firs} FIR` : ''}`;

/** One ruled row for each case, like the register of a station: number, offence, place, files, last change. */
function CaseRegister({ cases }: { cases: Cases }) {
    if (cases.items.length === 0) {
        return <p className={quiet}>No open case is assigned to you. <Link href="/cases" className="text-primary underline">See all your cases</Link>.</p>;
    }
    return (
        <ul className="divide-y">
            {cases.items.map((item) => (
                <li key={item.id}>
                    <Link
                        href={`/cases/${item.id}`}
                        className="group -mx-3 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 rounded-md px-3 py-3 hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring md:grid-cols-[7.5rem_minmax(0,1fr)_8rem_7rem_1rem]"
                    >
                        <span className="font-mono text-[15px] font-semibold text-primary group-hover:underline">{item.number}</span>
                        <span className="col-start-1 min-w-0 md:col-start-2">
                            <span className="block truncate text-[15px] font-medium leading-[23px]">{inWords(item.offence)}</span>
                            <span className="block truncate text-[13px] leading-[18px] text-muted-foreground">{item.station}</span>
                        </span>
                        <span className="col-start-2 row-start-1 text-right text-[13px] text-muted-foreground md:col-start-3 md:text-left">{filesOf(item)}</span>
                        <span className="col-start-2 row-start-2 text-right text-[13px] text-muted-foreground md:col-start-4 md:row-start-1 md:text-left">{date.format(new Date(item.updatedAt))}</span>
                        <ChevronRight className="hidden size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5 md:block" aria-hidden="true" />
                    </Link>
                </li>
            ))}
        </ul>
    );
}

const TOOLS: Array<{ href: string; label: string; hint: string; icon: LucideIcon }> = [
    { href: '/people', label: 'People', hint: 'Everyone in your cases', icon: Users },
    { href: '/graph-picker', label: 'Link chart', hint: 'Who is connected to whom', icon: Network },
    { href: '/cdr', label: 'Phone records', hint: 'Calls, handsets, SIMs', icon: PhoneCall },
    { href: '/money', label: 'Money trail', hint: 'Follow the transfers', icon: IndianRupee },
    { href: '/verify', label: 'Verify a file', hint: 'Is an export unchanged?', icon: ShieldCheck },
];

function Tools() {
    return (
        <nav aria-label="Shortcuts">
            <h2 className="border-b pb-2 text-lg font-semibold leading-[26px]">Tools</h2>
            <ul className="divide-y">
                {TOOLS.map(({ href, label, hint, icon: Icon }) => (
                    <li key={href}>
                        <Link href={href} className="group -mx-2 flex items-center gap-3 rounded-md px-2 py-2.5 hover:bg-accent/60 focus-visible:outline-2 focus-visible:outline-ring">
                            <Icon className="size-[18px] shrink-0 text-primary" aria-hidden="true" />
                            <span className="min-w-0">
                                <span className="block text-sm font-medium">{label}</span>
                                <span className="block text-[13px] leading-[18px] text-muted-foreground">{hint}</span>
                            </span>
                        </Link>
                    </li>
                ))}
            </ul>
        </nav>
    );
}

/** The officer's desk: what is waiting comes first, then their cases. Everything else stands at the side. */
export function HomeScreen({ summary, mayRegister = false }: { summary: DashboardSummary; mayRegister?: boolean }) {
    const { cases, toDecide, myRequests, security, accounts } = summary;
    return (
        <div className="mx-auto max-w-6xl space-y-8">
            <header className="flex flex-wrap items-end justify-between gap-4">
                <div>
                    <h1 className="text-[26px] font-semibold leading-8 tracking-tight">Home</h1>
                    <p className="mt-1 text-sm text-muted-foreground">
                        Signed in as {roleName(summary.role)}. Counted {moment.format(new Date(summary.generatedAt))}.
                    </p>
                </div>
                {mayRegister && (
                    <Link href="/cases/new" className={buttonVariants({ size: 'lg' })}>
                        <FolderPlus aria-hidden="true" /> New case
                    </Link>
                )}
            </header>

            <div className="grid gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1fr)_17rem]">
                <div className="min-w-0 space-y-8">
                    <Waiting summary={summary} />

                    {toDecide && toDecide.length > 0 && (
                        <Section title={`Waiting for your decision (${toDecide.length})`} action={{ href: '/approvals', label: 'Decide' }}>
                            <ul className="divide-y">
                                {toDecide.map((request) => (
                                    <li key={request.id} className="flex flex-wrap justify-between gap-2 py-2.5 text-sm">
                                        <span>
                                            <strong>{request.requester}</strong> asks for access for case {request.caseNumber}
                                            <span className="block text-muted-foreground">
                                                {inWords(request.purpose)}, {inWords(request.urgency).toLowerCase()}
                                            </span>
                                        </span>
                                        <span className="text-muted-foreground">Decide by {moment.format(new Date(request.dueAt))}</span>
                                    </li>
                                ))}
                            </ul>
                        </Section>
                    )}

                    {cases && (
                        <Section title={`Open cases (${cases.open})`} action={{ href: '/cases', label: cases.open > cases.items.length ? `All ${cases.open} open cases` : 'All cases' }}>
                            <CaseRegister cases={cases} />
                        </Section>
                    )}

                    {security && (
                        <Section title="Security" action={{ href: '/admin/audit-log', label: 'Open the audit log' }}>
                            {security.openAlerts.length === 0 && <p className={quiet}>No alert is open.</p>}
                            <Figures
                                rows={[
                                    ...security.openAlerts.map((a): [string, number] => [`${inWords(a.severity)} alerts open`, a.count]),
                                    ['Tripwire hits recorded', security.tripwireHits],
                                    ['Uses of emergency access', security.emergencyAccess],
                                ]}
                            />
                        </Section>
                    )}

                    {accounts && (
                        <Section title="Accounts">
                            <Figures
                                rows={[
                                    ['People with an account', accounts.users],
                                    ['Invitations not yet accepted', accounts.pendingInvites],
                                    ['With two-step verification on', accounts.withTwoStep],
                                ]}
                            />
                        </Section>
                    )}
                </div>

                <aside className="space-y-8">
                    {myRequests && myRequests.length > 0 && (
                        <Section title="Your open requests" action={{ href: '/approvals', label: 'All' }}>
                            <ul className="divide-y text-sm">
                                {myRequests.map((request) => (
                                    <li key={request.id} className="py-2.5">
                                        Case {request.caseNumber}: {inWords(request.status).toLowerCase()}
                                        <span className="block text-[13px] leading-[18px] text-muted-foreground">Answer due {moment.format(new Date(request.dueAt))}</span>
                                    </li>
                                ))}
                            </ul>
                        </Section>
                    )}
                    <Tools />
                </aside>
            </div>
        </div>
    );
}
