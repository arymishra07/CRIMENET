"use client";

export function SandboxRibbon() {
  const isSandbox = process.env.NEXT_PUBLIC_APP_ENV === "sandbox";

  if (!isSandbox) return null;

  return (
    <div className="pointer-events-none fixed z-50 overflow-hidden w-40 h-40 right-0 top-0">
      <div className="absolute transform rotate-45 bg-attention text-primary-foreground font-mono text-[10px] font-bold py-1 w-64 text-center right-[-60px] top-[32px] shadow-sm tracking-widest opacity-80">
        SANDBOX
      </div>
    </div>
  );
}
