'use client';

import { useState } from 'react';
import { Layers } from 'lucide-react';
import { Slider } from '@/components/ui/slider';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import type { LayerId } from '../hooks/use-map-layers';

export interface LayerConfig {
  id: LayerId;
  label: string;
  visible: boolean;
  opacity: number; // 0–1
}

interface LayerManagerProps {
  layers: LayerConfig[];
  onToggle: (id: LayerId) => void;
  onOpacityChange: (id: LayerId, value: number) => void;
  legendItems: { label: string; color: string }[];
}

export function LayerManager({ layers, onToggle, onOpacityChange, legendItems }: LayerManagerProps) {
  // On a phone the panel would cover the whole map, so it starts closed there.
  const [open, setOpen] = useState(() => !window.matchMedia?.('(max-width: 640px)').matches);
  return (
    <aside aria-label="Map layers" className="w-56 shrink-0 rounded-xl border bg-background text-xs shadow-lg">
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className={cn('flex w-full items-center gap-2 px-3 py-2 text-left font-semibold', open && 'border-b')}>
        <Layers aria-hidden="true" className="size-3.5 text-muted-foreground" /> Map layers
      </button>
      {open && (
        <>
          <ul className="space-y-1 p-2">
            {layers.map((layer) => (
              <li key={layer.id} className="space-y-1.5 rounded-md px-1 py-1">
                <label className={cn('flex items-center gap-2 font-medium', !layer.visible && 'text-muted-foreground')}>
                  <Switch checked={layer.visible} onCheckedChange={() => onToggle(layer.id)} size="sm" aria-label={`Toggle ${layer.label}`} />
                  {layer.label}
                </label>
                {layer.visible && (
                  <Slider min={0} max={100} value={[Math.round(layer.opacity * 100)]} aria-label={`${layer.label} opacity`} className="h-3 pl-9"
                    onValueChange={(value) => onOpacityChange(layer.id, (typeof value === 'number' ? value : (value[0] ?? 0)) / 100)} />
                )}
              </li>
            ))}
          </ul>
          <div className="space-y-1.5 border-t px-3 py-2 text-muted-foreground">
            {legendItems.length > 0 && (
              <>
                <p className="font-semibold">Recorded incidents per cell</p>
                <ul className="space-y-1">
                  {legendItems.map((item) => (
                    <li key={item.label} className="flex items-center gap-2">
                      <span aria-hidden="true" className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: item.color }} /> {item.label}
                    </li>
                  ))}
                </ul>
              </>
            )}
            <p>Cells stand for the last 30 days, whatever days are chosen below. Grave and new cases weigh more. They show what was reported, not what will happen.</p>
          </div>
        </>
      )}
    </aside>
  );
}
