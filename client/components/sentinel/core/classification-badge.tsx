import React from 'react';
import { Shield, ShieldAlert, ShieldBan } from 'lucide-react';

export type ClassificationType = 'ROUTINE' | 'SENSITIVE' | 'RESTRICTED';

export interface ClassificationBadgeProps {
  level: ClassificationType;
  className?: string;
}

const config: Record<ClassificationType, { bg: string, text: string, icon: any }> = {
  ROUTINE: { bg: 'bg-primary/10', text: 'text-primary', icon: Shield },
  SENSITIVE: { bg: 'bg-attention/10', text: 'text-attention', icon: ShieldAlert },
  RESTRICTED: { bg: 'bg-threat/10', text: 'text-threat', icon: ShieldBan },
};

export const ClassificationBadge: React.FC<ClassificationBadgeProps> = ({ level, className = '' }) => {
  const { bg, text, icon: Icon } = config[level];

  return (
    <div
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm border border-current/20 text-xs font-medium ${bg} ${text} ${className}`}
    >
      <Icon className="w-3.5 h-3.5" />
      <span>{level.charAt(0) + level.slice(1).toLowerCase()}</span>
    </div>
  );
};
