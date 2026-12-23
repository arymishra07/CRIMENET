"use client";

import { useEffect } from "react";
import { apiClient } from "@/lib/api/client";
import { INLINE_ERRORS } from "@/lib/api/inline-errors";

const INPUT = ["pointerdown", "keydown", "wheel", "touchstart"] as const;
const EVERY_MS = 60_000;

/**
 * Tells the server that a person is at the screen. Pages refresh themselves in the background, so
 * requests alone do not show that, and the server ends a session nobody is using.
 */
export function ActivityReporter() {
    useEffect(() => {
        let last = -Infinity;
        const report = () => {
            if (Date.now() - last < EVERY_MS) return;
            last = Date.now();
            // Losing one is harmless: the next key or click sends another.
            void apiClient.POST("/api/me/activity", { headers: INLINE_ERRORS }).catch(() => {});
        };
        for (const name of INPUT) window.addEventListener(name, report, { passive: true, capture: true });
        return () => {
            for (const name of INPUT) window.removeEventListener(name, report, { capture: true });
        };
    }, []);

    return null;
}
