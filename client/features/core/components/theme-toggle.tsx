// @ts-nocheck
'use client';

import * as React from 'react';
import { useState, useEffect, useSyncExternalStore } from 'react';
import { useTheme } from 'next-themes';
import { Sun, Moon, Contrast, Laptop } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface ThemeOption {
  value: string;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  description: string;
}

export const THEME_OPTIONS: ThemeOption[] = [
  {
    value: 'light',
    label: 'Light Mode',
    shortLabel: 'Light',
    icon: Sun,
    description: 'Crisp paper-white theme for well-lit environments',
  },
  {
    value: 'dark',
    label: 'Dark Mode',
    shortLabel: 'Dark',
    icon: Moon,
    description: 'Dark-first ink navy theme for reduced eye strain',
  },
  {
    value: 'theme-high-contrast',
    label: 'High Contrast',
    shortLabel: 'Contrast',
    icon: Contrast,
    description: 'WCAG AAA compliant pure black/white theme with vivid accents',
  },
];

export interface ThemeToggleProps {
  className?: string;
  variant?: 'segmented' | 'compact' | 'dropdown';
  showLabel?: boolean;
}

/**
 * Accessible ThemeToggle component with Light, Dark, and High-Contrast options.
 * Follows WAI-ARIA radiogroup pattern with keyboard navigation support.
 */
export function ThemeToggle({
  className,
  variant = 'segmented',
  showLabel = false,
}: ThemeToggleProps) {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(() => () => {}, () => true, () => false);

  // Prevent hydration mismatch
  

  if (!mounted) {
    return (
      <div
        className={cn(
          'inline-flex items-center gap-1 p-1 rounded-lg bg-surface-sunken border border-border h-9 opacity-50',
          className
        )}
        aria-hidden="true"
      >
        <span className="w-7 h-7 rounded-md bg-muted/40 animate-pulse" />
        <span className="w-7 h-7 rounded-md bg-muted/40 animate-pulse" />
        <span className="w-7 h-7 rounded-md bg-muted/40 animate-pulse" />
      </div>
    );
  }

  const currentTheme = theme || 'dark';

  if (variant === 'compact') {
    // Cycles between Light -> Dark -> High Contrast on click
    const nextThemeMap: Record<string, string> = {
      light: 'dark',
      dark: 'theme-high-contrast',
      'theme-high-contrast': 'light',
    };

    const activeOption = THEME_OPTIONS.find((opt) => opt.value === currentTheme) || THEME_OPTIONS[1];
    const ActiveIcon = activeOption.icon;

    const handleCycleTheme = () => {
      const next = nextThemeMap[currentTheme] || 'light';
      setTheme(next);
    };

    return (
      <button
        type="button"
        onClick={handleCycleTheme}
        aria-label={`Current theme: ${activeOption.label}. Click to cycle theme.`}
        title={`Theme: ${activeOption.label}`}
        className={cn(
          'inline-flex items-center justify-center p-2 rounded-md transition-colors',
          'bg-surface-elevated hover:bg-surface-sunken text-foreground border border-border',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
          className
        )}
      >
        <ActiveIcon className="w-4 h-4" />
        {showLabel && <span className="ml-2 text-xs font-medium">{activeOption.shortLabel}</span>}
      </button>
    );
  }

  return (
    <div
      role="radiogroup"
      aria-label="Color Theme Selection"
      className={cn(
        'inline-flex items-center p-0.5 rounded-lg bg-surface-sunken border border-border text-foreground',
        className
      )}
    >
      {THEME_OPTIONS.map((option) => {
        const Icon = option.icon;
        const isSelected = currentTheme === option.value;

        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={isSelected}
            aria-label={option.label}
            title={`${option.label}: ${option.description}`}
            onClick={() => setTheme(option.value)}
            className={cn(
              'inline-flex items-center justify-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md transition-all',
              'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary',
              isSelected
                ? 'bg-surface-elevated text-primary font-semibold shadow-sm border border-primary/30'
                : 'text-muted-foreground hover:text-foreground hover:bg-surface-elevated/50 border border-transparent'
            )}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            {(showLabel || variant !== 'segmented') && (
              <span className="hidden sm:inline">{option.shortLabel}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export default ThemeToggle;
