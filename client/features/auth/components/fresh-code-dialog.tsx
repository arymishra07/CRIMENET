"use client";

import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { FRESH_CODE_EVENT } from "@/lib/api/step-up";
import { CodeForm } from "./code-form";

/** Asks for a code when the server has refused an action for want of a recent one. */
export function FreshCodeDialog() {
    const [open, setOpen] = useState(false);

    useEffect(() => {
        const show = () => setOpen(true);
        window.addEventListener(FRESH_CODE_EVENT, show);
        return () => window.removeEventListener(FRESH_CODE_EVENT, show);
    }, []);

    return (
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>Confirm it is you</DialogTitle>
                    <DialogDescription>
                        This action needs a code from the last 10 minutes. Nothing has been changed yet.
                    </DialogDescription>
                </DialogHeader>
                <CodeForm
                    onAccepted={() => {
                        setOpen(false);
                        toast.success("Code accepted. Now carry out the action again.");
                    }}
                />
            </DialogContent>
        </Dialog>
    );
}
