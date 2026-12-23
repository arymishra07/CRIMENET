/**
 * The small sum our server asks for before a way in is used. The browser does it with its own
 * SHA-256; nothing is loaded from anywhere and no other service is asked.
 */
export type CheckPurpose = "sign-in" | "sample-sign-in" | "code" | "backup-code";
export type CheckHeaders = { "X-Browser-Check": string };

interface Task {
    task: string;
    bits: number;
    parts: number;
}

/** Hashes asked for at once. More is no faster on a slow computer and only wastes work at the end. */
const AT_ONCE = 64;
const NO_ANSWER = "The server could not be reached. Try again.";

async function solve({ task, bits, parts }: Task): Promise<string> {
    const text = new TextEncoder();
    const numbers: number[] = [];
    for (let part = 0; part < parts; part++) {
        for (let from = 0; numbers.length === part; from += AT_ONCE) {
            const hashes = await Promise.all(
                Array.from({ length: AT_ONCE }, (_, i) => crypto.subtle.digest("SHA-256", text.encode(`${task}:${part}:${from + i}`))),
            );
            const at = hashes.findIndex((hash) => new DataView(hash).getUint32(0) >>> (32 - bits) === 0);
            if (at >= 0) numbers.push(from + at);
        }
    }
    return `${task};${numbers.join(",")}`;
}

async function solvedTask(purpose: CheckPurpose): Promise<CheckHeaders> {
    if (!globalThis.crypto?.subtle) {
        throw new Error("This browser cannot do the check. Open the page at its https address, in a current browser.");
    }
    const response = await fetch("/api/auth/browser-check", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ purpose }),
    }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as (Partial<Task> & { message?: string }) | null;
    // The server says how long to wait after too many tries.
    if (!response?.ok || !answer?.task) throw new Error(answer?.message ?? NO_ANSWER);
    return { "X-Browser-Check": await solve(answer as Task) };
}

/**
 * Makes a request with a solved task. The server answers 428 when the task has become too old or,
 * after many tries, too easy; it is then done again with a new one, twice at most.
 */
export async function withBrowserCheck<T extends { status: number }>(
    purpose: CheckPurpose,
    send: (headers: CheckHeaders) => Promise<T>,
    onChecking: (checking: boolean) => void = () => {},
): Promise<T> {
    for (let again = 2; ; again--) {
        onChecking(true);
        const headers = await solvedTask(purpose).finally(() => onChecking(false));
        const answer = await send(headers);
        if (answer.status !== 428 || again === 0) return answer;
    }
}
