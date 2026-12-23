import React from 'react';
import { motion } from 'motion/react';
import { Search } from 'lucide-react';

export interface EmptyStateProps {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
  icon?: React.ReactNode;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({ 
  title, 
  description, 
  actionLabel, 
  onAction,
  icon = <Search className="w-12 h-12 text-foreground/30" />,
  className = ''
}) => {
  return (
    <motion.div 
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      className={`flex flex-col items-center justify-center p-8 text-center border-2 border-dashed border-foreground/20 rounded-xl bg-background/50 ${className}`}
    >
      <div className="mb-4 p-4 bg-foreground/5 rounded-full">
        {icon}
      </div>
      <h3 className="text-lg font-semibold text-foreground mb-2">{title}</h3>
      <p className="text-sm text-foreground/60 max-w-sm mb-6">{description}</p>
      
      {actionLabel && (
        <button 
          onClick={onAction}
          className="px-4 py-2 bg-primary text-primary-foreground text-sm font-medium rounded-md hover:bg-primary/90 transition-colors focus:outline-none focus:ring-2 focus:ring-primary focus:ring-offset-2 focus:ring-offset-background"
        >
          {actionLabel}
        </button>
      )}
    </motion.div>
  );
};
