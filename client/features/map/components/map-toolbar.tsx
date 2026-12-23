'use client';

import { cn } from '@/lib/utils';
import {
  Download,
  Mountain, Sun, Moon, Monitor, Loader2,
} from 'lucide-react';

export interface MapToolbarProps {
  onExportSnapshot: () => void;
  isExporting: boolean;
  coordinate?: [number, number]; // [lng, lat]
  theme: 'dark' | 'light' | 'grayscale';
  onThemeChange: (theme: 'dark' | 'light' | 'grayscale') => void;
  on3DToggle: () => void;
  is3D: boolean;
}


function ToolButton({
  label, icon, onClick, active = false, disabled = false,
}: {
  label: string; icon: React.ReactNode; onClick: () => void;
  active?: boolean; disabled?: boolean;
}) {
  return (
    <button
      type="button" title={label} aria-label={label}
      aria-pressed={active} disabled={disabled} onClick={onClick}
      className={cn(
        'flex size-8 items-center justify-center rounded-lg transition-colors',
        'disabled:pointer-events-none disabled:opacity-40',
        active
          ? 'bg-primary text-primary-foreground shadow-sm'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      {icon}
    </button>
  );
}

const THEMES: Array<'dark' | 'light' | 'grayscale'> = ['dark', 'light', 'grayscale'];

function ThemeIcon({ theme }: { theme: 'dark' | 'light' | 'grayscale' }) {
  if (theme === 'light') return <Sun className="size-4" />;
  if (theme === 'grayscale') return <Monitor className="size-4" />;
  return <Moon className="size-4" />;
}

export function MapToolbar({
  onExportSnapshot, isExporting,
  coordinate,
  theme, onThemeChange, on3DToggle, is3D,
}: MapToolbarProps) {
  const nextTheme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]!;

  return (
    <div className="flex flex-col gap-2">
      {/* Vertical tool buttons */}
      <div className="flex flex-col gap-1 rounded-xl border border-border bg-background/90 backdrop-blur-md shadow-lg p-1.5">
        <ToolButton
          label={is3D ? 'Disable 3D' : 'Enable 3D'}
          icon={<Mountain className="size-4" />}
          active={is3D}
          onClick={on3DToggle}
        />
        <ToolButton
          label={`Switch to ${nextTheme} theme`}
          icon={<ThemeIcon theme={theme} />}
          onClick={() => onThemeChange(nextTheme)}
        />
        <div className="mx-1 h-px bg-border" />
        <ToolButton
          label="Export snapshot"
          icon={isExporting
            ? <Loader2 className="size-4 animate-spin" />
            : <Download className="size-4" />}
          disabled={isExporting}
          onClick={onExportSnapshot}
        />
      </div>

      {/* Coordinate display */}
      {coordinate && (
        <div className="rounded-lg border border-border bg-background/90 backdrop-blur-md shadow px-2.5 py-1.5 text-[10px] font-mono tabular-nums text-muted-foreground text-center">
          {coordinate[1].toFixed(5)}°N<br />
          {coordinate[0].toFixed(5)}°E
        </div>
      )}
    </div>
  );
}
