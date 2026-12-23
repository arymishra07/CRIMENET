"use client";
import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Eye, EyeOff, ShieldAlert } from 'lucide-react';

export interface MaskedFieldProps {
  value: string;
  label?: string;
  reason?: string;
  onUnmaskRequest?: () => Promise<boolean> | boolean;
  className?: string;
}

export const MaskedField: React.FC<MaskedFieldProps> = ({ 
  value, 
  label, 
  reason = 'RESTRICTED CLEARANCE REQUIRED',
  onUnmaskRequest,
  className = ''
}) => {
  const [isMasked, setIsMasked] = useState(true);
  const [isPending, setIsPending] = useState(false);

  const handleToggle = async () => {
    if (!isMasked) {
      setIsMasked(true);
      return;
    }

    if (onUnmaskRequest) {
      setIsPending(true);
      try {
        const approved = await onUnmaskRequest();
        if (approved) setIsMasked(false);
      } finally {
        setIsPending(false);
      }
    } else {
      setIsMasked(false);
    }
  };

  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      {label && <span className="text-xs font-semibold text-foreground/70">{label}</span>}
      <div className="relative flex items-center justify-between p-3 rounded bg-background border border-foreground/20 overflow-hidden">
        <AnimatePresence mode="wait">
          {isMasked ? (
            <motion.div
              key="masked"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="flex items-center gap-2 text-threat font-mono text-sm"
            >
              <ShieldAlert className="w-4 h-4" />
              <span>{reason}</span>
            </motion.div>
          ) : (
            <motion.div
              key="unmasked"
              initial={{ filter: 'blur(10px)', opacity: 0 }}
              animate={{ filter: 'blur(0px)', opacity: 1 }}
              exit={{ filter: 'blur(10px)', opacity: 0 }}
              className="font-mono text-sm text-foreground"
            >
              {value}
            </motion.div>
          )}
        </AnimatePresence>

        <button
          onClick={handleToggle}
          disabled={isPending}
          className="ml-4 p-1.5 rounded bg-foreground/10 hover:bg-foreground/20 text-foreground/70 transition-colors disabled:opacity-50"
          aria-label={isMasked ? "Unmask field" : "Mask field"}
        >
          {isPending ? (
            <motion.div animate={{ rotate: 360 }} transition={{ repeat: Infinity, duration: 1, ease: "linear" }}>
              <ShieldAlert className="w-4 h-4" />
            </motion.div>
          ) : isMasked ? (
            <Eye className="w-4 h-4" />
          ) : (
            <EyeOff className="w-4 h-4" />
          )}
        </button>
      </div>
    </div>
  );
};
