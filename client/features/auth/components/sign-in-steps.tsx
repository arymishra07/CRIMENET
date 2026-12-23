import { cn } from "@/lib/utils";
import { Spinner } from "@/components/ui/spinner";

const STEPS = ["Account", "Code"];

/** The two steps of a sign-in and where one is. */
export function SignInSteps({ now }: { now: 1 | 2 }) {
    return (
        <ol aria-label="Steps" className="flex gap-6 text-sm">
            {STEPS.map((name, index) => {
                const here = index + 1 === now;
                return (
                    <li
                        key={name}
                        aria-current={here ? "step" : undefined}
                        className={cn("border-b-2 pb-1", here ? "border-primary font-medium" : "border-transparent text-muted-foreground")}
                    >
                        {index + 1} {name}
                    </li>
                );
            })}
        </ol>
    );
}

export function CheckingBrowser() {
    return (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner /> Checking this browser…
        </p>
    );
}
