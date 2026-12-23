import React from 'react';
import { motion } from 'motion/react';

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

export interface RiskChipProps {
  level: RiskLevel;
  className?: string;
}

const riskStyles: Record<RiskLevel, { bg: string, text: string, border: string }> = {
  low: { bg: 'bg-verified/10', text: 'text-verified', border: 'border-verified/30' },
  medium: { bg: 'bg-attention/10', text: 'text-attention', border: 'border-attention/30' },
  high: { bg: 'bg-threat/20', text: 'text-threat', border: 'border-threat/50' },
  critical: { bg: 'bg-threat', text: 'text-background', border: 'border-threat' },
};

export const RiskChip: React.FC<RiskChipProps> = ({ level, className = '' }) => {
  const styles = riskStyles[level] || riskStyles.low;

  return (
    <motion.span 
      initial={{ scale: 0.9, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      className={`inline-flex items-center px-2 py-1 rounded text-xs font-bold border ${styles.bg} ${styles.text} ${styles.border} ${className}`}
    >
      Risk: {level}
    </motion.span>
  );
};
