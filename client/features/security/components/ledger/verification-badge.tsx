import React from 'react';
import { CheckCircle2, CircleDashed, Loader2, ShieldAlert, WifiOff } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type { Verification } from './types';

export function VerificationBadge({ check }: { check: Verification | undefined }) {
  if (check === 'checking') {
    return (
      <Badge variant="outline" className="gap-1 text-[10px]">
        <Loader2 className="w-3 h-3 animate-spin" /> Checking
      </Badge>
    );
  }
  if (check === 'unavailable') {
    return (
      <Badge variant="outline" className="gap-1 text-[10px] border-attention text-foreground">
        <WifiOff className="w-3 h-3" /> Could not check
      </Badge>
    );
  }
  if (!check) {
    return (
      <Badge variant="outline" className="gap-1 text-[10px] text-muted-foreground">
        <CircleDashed className="w-3 h-3" /> Not checked
      </Badge>
    );
  }
  return check.valid ? (
    <Badge variant="outline" className="gap-1 text-[10px] border-verified text-foreground">
      <CheckCircle2 className="w-3 h-3 text-verified" /> Verified
    </Badge>
  ) : (
    <Badge variant="destructive" className="gap-1 text-[10px]" title={check.reason}>
      <ShieldAlert className="w-3 h-3" /> Failed
    </Badge>
  );
}
