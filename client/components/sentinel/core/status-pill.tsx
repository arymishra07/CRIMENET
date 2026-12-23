import React from 'react';
import { CheckCircle2, AlertTriangle, Info, XCircle } from 'lucide-react';

export type StatusVariant = 'info' | 'success' | 'warning' | 'error';

export interface StatusPillProps {
  status: StatusVariant;
  label: string;
  className?: string;
}

const variantStyles: Record<StatusVariant, { bg: string, text: string, icon: React.ReactNode }> = {
  // Nothing to do. Marigold is kept for what a person has to look at.
  info: { bg: 'bg-muted', text: 'text-muted-foreground', icon: <Info className="w-3 h-3 mr-1.5" /> },
  success: { bg: 'bg-verified/10', text: 'text-verified', icon: <CheckCircle2 className="w-3 h-3 mr-1.5" /> },
  warning: { bg: 'bg-attention/10', text: 'text-attention', icon: <AlertTriangle className="w-3 h-3 mr-1.5" /> },
  error: { bg: 'bg-threat/10', text: 'text-threat', icon: <XCircle className="w-3 h-3 mr-1.5" /> },
};

export const StatusPill: React.FC<StatusPillProps> = ({ status, label, className = '' }) => {
  const { bg, text, icon } = variantStyles[status] || variantStyles.info;

  return (
    <div
      className={`inline-flex items-center rounded-md border border-current/20 px-2 py-0.5 text-xs font-medium ${bg} ${text} ${className}`}
    >
      {icon}
      {label}
    </div>
  );
};
