'use client';
import { useSyncExternalStore } from 'react';

import React, { useEffect, useState } from 'react';

export interface SandboxRibbonProps {
  /**
   * Explicit override for sandbox mode visibility.
   * If omitted, reads process.env.NEXT_PUBLIC_SANDBOX_MODE.
   */
  enabled?: boolean;
  /**
   * Corner position for the diagonal ribbon.
   * Defaults to 'top-right'.
   */
  position?: 'top-right' | 'top-left';
  /**
   * Text label to display across the diagonal ribbon.
   * Defaults to 'SANDBOX'.
   */
  label?: string;
}

export function SandboxRibbon({
  enabled,
  position = 'top-right',
  label = 'SANDBOX',
}: SandboxRibbonProps) {
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false);

  

  const envValue = process.env.NEXT_PUBLIC_SANDBOX_MODE;
  const isEnvSandbox =
    envValue === 'true' || envValue === '1' || envValue === 'yes';
  const showRibbon = enabled !== undefined ? enabled : isEnvSandbox;

  if (!mounted || !showRibbon) {
    return null;
  }

  const isTopRight = position === 'top-right';

  return (
    <div
      role="status"
      aria-label="Sandbox Demo Mode Active"
      data-testid="sandbox-ribbon-container"
      className="pointer-events-none fixed inset-0 z-[9999] overflow-hidden select-none"
    >
      <div
        className={`absolute top-0 ${
          isTopRight ? 'right-0' : 'left-0'
        } w-48 h-48 overflow-hidden pointer-events-none`}
      >
        <div
          data-testid="sandbox-ribbon"
          className={`absolute top-[34px] ${
            isTopRight
              ? 'right-[-48px] rotate-45'
              : 'left-[-48px] -rotate-45'
          } w-[220px] bg-amber-500/95 dark:bg-amber-400/95 text-amber-950 font-black text-[11px] text-center py-1.5 shadow-xl border-y border-amber-300 dark:border-amber-200 select-none drop-shadow-md`}
        >
          {label}
        </div>
      </div>
    </div>
  );
}

export default SandboxRibbon;
