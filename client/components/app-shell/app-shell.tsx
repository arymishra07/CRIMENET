"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogOut, ShieldCheck } from "lucide-react";
import {
    Sidebar,
    SidebarContent,
    SidebarFooter,
    SidebarGroup,
    SidebarGroupContent,
    SidebarGroupLabel,
    SidebarHeader,
    SidebarInset,
    SidebarMenu,
    SidebarMenuButton,
    SidebarMenuItem,
    SidebarProvider,
    SidebarTrigger,
} from "@/components/ui/sidebar";
import { ThemeToggle } from "@/features/core/components/theme-toggle";
import { signOut, useSession } from "@/features/auth/lib/auth-client";
import { AuthenticatorReminder } from "@/features/auth/components/authenticator-reminder";
import { FreshCodeDialog } from "@/features/auth/components/fresh-code-dialog";
import { LastSignIn } from "@/features/auth/components/last-sign-in";
import { usePermissions } from "@/lib/hooks/use-can";
import { ActivityReporter } from "./activity-reporter";
import { GoTo } from "./go-to";
import { roleName } from "@/lib/roles";
import { adminItems, oversightItems, visibleItems, workItems, type NavItem, type Permission } from "./nav-items";

function NavGroup({ label, items }: { label: string; items: NavItem[] }) {
    const pathname = usePathname();
    const { data } = usePermissions();
    const permissions: Permission[] = Array.isArray(data) ? data : [];
    const visible = visibleItems(items, permissions);

    if (visible.length === 0) return null;

    return (
        <SidebarGroup>
            <SidebarGroupLabel>{label}</SidebarGroupLabel>
            <SidebarGroupContent>
                <SidebarMenu>
                    {visible.map((item) => (
                        <SidebarMenuItem key={item.href}>
                            <SidebarMenuButton
                                render={<Link href={item.href} />}
                                isActive={pathname === item.href || pathname.startsWith(`${item.href}/`)}
                            >
                                <item.icon className="h-4 w-4" />
                                <span>{item.title}</span>
                            </SidebarMenuButton>
                        </SidebarMenuItem>
                    ))}
                </SidebarMenu>
            </SidebarGroupContent>
        </SidebarGroup>
    );
}

/** The one frame around every signed-in page. */
export function AppShell({ children }: { children: ReactNode }) {
    const { data: session } = useSession();
    const user = session?.user as { name?: string; role?: string | null } | undefined;

    return (
        <SidebarProvider>
            <ActivityReporter />
            <FreshCodeDialog />
            <Sidebar>
                <SidebarHeader className="px-4 py-3 text-base font-semibold">CrimeNet</SidebarHeader>
                <SidebarContent>
                    <NavGroup label="Investigation" items={workItems} />
                    <NavGroup label="Oversight" items={oversightItems} />
                    <NavGroup label="Administration" items={adminItems} />
                </SidebarContent>
                <SidebarFooter>
                    <SidebarMenu>
                        <SidebarMenuItem>
                            <SidebarMenuButton render={<Link href="/mfa" />}>
                                <ShieldCheck className="h-4 w-4" />
                                <span>Two-step verification</span>
                            </SidebarMenuButton>
                        </SidebarMenuItem>
                        <SidebarMenuItem>
                            <SidebarMenuButton
                                onClick={async () => {
                                    await signOut({ fetchOptions: { onSuccess: () => window.location.assign("/login") } });
                                }}
                            >
                                <LogOut className="h-4 w-4" />
                                <span>Sign out</span>
                            </SidebarMenuButton>
                        </SidebarMenuItem>
                    </SidebarMenu>
                </SidebarFooter>
            </Sidebar>
            <SidebarInset className="min-w-0">
                <header className="flex h-14 items-center justify-between gap-3 border-b px-4">
                    <SidebarTrigger />
                    <div className="flex min-w-0 flex-1 justify-center">
                        <GoTo />
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                        {user?.name ? (
                            <span className="hidden truncate text-sm md:inline">
                                {user.name}
                                {user.role ? <span className="text-muted-foreground"> · {roleName(user.role)}</span> : null}
                            </span>
                        ) : null}
                        <ThemeToggle />
                    </div>
                </header>
                <LastSignIn />
                <AuthenticatorReminder />
                <div className="flex-1 overflow-x-auto p-4 md:p-6">{children}</div>
            </SidebarInset>
        </SidebarProvider>
    );
}
