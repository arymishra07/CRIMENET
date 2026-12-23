"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import {
    CommandDialog,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
} from "@/components/ui/command";
import { usePermissions } from "@/lib/hooks/use-can";
import { adminItems, oversightItems, visibleItems, workItems, type NavItem, type Permission } from "./nav-items";

const GROUPS: Array<{ label: string; items: NavItem[] }> = [
    { label: "Investigation", items: workItems },
    { label: "Oversight", items: oversightItems },
    { label: "Administration", items: adminItems },
];

/** A search-style button in the top bar that opens a list of the screens this role may open. Ctrl+K opens it too. */
export function GoTo() {
    const router = useRouter();
    const [open, setOpen] = useState(false);
    const { data } = usePermissions();
    const permissions: Permission[] = Array.isArray(data) ? data : [];

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
                event.preventDefault();
                setOpen((current) => !current);
            }
        };
        window.addEventListener("keydown", onKey);
        return () => window.removeEventListener("keydown", onKey);
    }, []);

    const visible = GROUPS.map((group) => ({
        ...group,
        items: visibleItems(group.items, permissions),
    })).filter((group) => group.items.length > 0);

    return (
        <>
            <button
                type="button"
                onClick={() => setOpen(true)}
                aria-label="Go to a screen"
                className="flex h-9 w-full max-w-sm items-center gap-2 rounded-lg border bg-background px-3 text-sm text-muted-foreground transition hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            >
                <Search className="size-4 shrink-0" aria-hidden="true" />
                <span className="flex-1 truncate text-left">Go to a screen...</span>
                <kbd className="hidden rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px] sm:inline">Ctrl K</kbd>
            </button>
            <CommandDialog open={open} onOpenChange={setOpen} title="Go to a screen" description="Type a screen name, then press Enter.">
                <CommandInput placeholder="Type a screen name" />
                <CommandList>
                    <CommandEmpty>No screen matches.</CommandEmpty>
                    {visible.map((group) => (
                        <CommandGroup key={group.label} heading={group.label}>
                            {group.items.map((item) => (
                                <CommandItem
                                    key={item.href}
                                    value={item.title}
                                    onSelect={() => {
                                        setOpen(false);
                                        router.push(item.href);
                                    }}
                                >
                                    <item.icon className="size-4" />
                                    {item.title}
                                </CommandItem>
                            ))}
                        </CommandGroup>
                    ))}
                </CommandList>
            </CommandDialog>
        </>
    );
}
