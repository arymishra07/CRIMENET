import { BookOpenText, Briefcase, Building2, Eraser, FileKey, FileText, FileWarning, Home, IndianRupee, Map as MapIcon, Network, Phone, ScrollText, ShieldCheck, Upload, UserCog, Users, Vault } from "lucide-react";

export interface NavItem {
    title: string;
    href: string;
    icon: React.ComponentType<{ className?: string }>;
    /** Permission resource that must be readable; absent means every signed-in user. */
    resource?: string;
    /** Needed where having some right on the resource is not enough. */
    action?: string;
}

export type Permission = { resource: string; action: string };

export const isVisible = (item: NavItem, permissions: Permission[]) =>
    !item.resource || permissions.some((p) => p.resource === item.resource && (!item.action || p.action === item.action));

/** Accounts that open no case have one page, and that is their home. */
const OWN_PAGES = [
    { href: "/uploads", resource: "uploadReceipt", action: "read" },
    { href: "/released", resource: "releasedPackage", action: "read" },
    { href: "/station", resource: "signInSecurity", action: "manage" },
];
export const ownPage = (permissions: Permission[]) =>
    OWN_PAGES.find(({ resource, action }) => permissions.some((p) => p.resource === resource && p.action === action))?.href;

/** What the menu and the go-to list show of one group. */
export const visibleItems = (items: NavItem[], permissions: Permission[]) =>
    items.filter((item) => isVisible(item, permissions) && !(item.href === "/home" && ownPage(permissions)));

/** Every href is an existing page (checked by a test). */
export const workItems: NavItem[] = [
    { title: "Home", href: "/home", icon: Home },
    { title: "Cases", href: "/cases", icon: Briefcase, resource: "case" },
    { title: "People", href: "/people", icon: Users, resource: "person" },
    { title: "Link chart", href: "/graph-picker", icon: Network, resource: "graph" },
    { title: "Map", href: "/map", icon: MapIcon, resource: "map" },
    { title: "Phone records", href: "/cdr", icon: Phone, resource: "cdr" },
    { title: "Money trail", href: "/money", icon: IndianRupee, resource: "money" },
    { title: "Verify a file", href: "/verify", icon: ShieldCheck, resource: "evidence", action: "read" },
    { title: "Hand in files", href: "/uploads", icon: Upload, resource: "uploadReceipt" },
    { title: "Released reports", href: "/released", icon: FileText, resource: "releasedPackage" },
];

export const oversightItems: NavItem[] = [
    { title: "Access requests", href: "/approvals", icon: FileKey, resource: "accessRequest" },
    { title: "Station", href: "/station", icon: Building2, resource: "signInSecurity" },
    { title: "Erasure requests", href: "/admin/erasure", icon: Eraser, resource: "erasure" },
    { title: "Outside changes", href: "/outside-changes", icon: FileWarning, resource: "outsideChange" },
    { title: "Audit log", href: "/admin/audit-log", icon: ScrollText, resource: "audit" },
    { title: "Ledger", href: "/ledger", icon: Vault, resource: "audit" },
];

export const adminItems: NavItem[] = [
    { title: "Users", href: "/admin/users", icon: UserCog, resource: "userManagement" },
    { title: "Second reader", href: "/admin/second-reader", icon: BookOpenText, resource: "system" },
];
