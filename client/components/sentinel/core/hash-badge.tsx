"use client";
import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Copy, Check, ShieldCheck } from 'lucide-react';

export interface HashBadgeProps {
  hash: string;
  verified?: boolean;
  truncateAt?: number;
  className?: string;
}

export const HashBadge: React.FC<HashBadgeProps> = ({ hash, verified = false, truncateAt = 8, className = '' }) => {
  const [copied, setCopied] = useState(false);

  const displayHash = truncateAt && hash.length > truncateAt * 2
    ? `${hash.substring(0, truncateAt)}...${hash.substring(hash.length - truncateAt)}`
    : hash;

  const handleCopy = () => {
    navigator.clipboard.writeText(hash);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className={`inline-flex items-center gap-2 bg-background border border-foreground/20 rounded pl-2 pr-1 py-1 font-mono text-xs ${className}`}>
      <span className="text-foreground/80">{displayHash}</span>
      {verified && (
        <span title="Verified Hash" className="text-verified">
          <ShieldCheck className="w-3.5 h-3.5" />
        </span>
      )}
      <motion.button
        whileHover={{ scale: 1.1 }}
        whileTap={{ scale: 0.9 }}
        onClick={handleCopy}
        className="text-foreground/50 hover:text-foreground transition-colors p-1 rounded hover:bg-foreground/10"
        aria-label="Copy hash"
      >
        {copied ? <Check className="w-3.5 h-3.5 text-verified" /> : <Copy className="w-3.5 h-3.5" />}
      </motion.button>
    </div>
  );
};
