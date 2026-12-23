import React from 'react';
import { motion } from 'motion/react';
import { Filter, X, Save, Bookmark } from 'lucide-react';

export interface FilterChip {
  id: string;
  label: string;
  value: string;
}

export interface FilterBarProps {
  filters: FilterChip[];
  onRemoveFilter: (id: string) => void;
  onClearAll: () => void;
  onSaveView?: () => void;
  className?: string;
}

export const FilterBar: React.FC<FilterBarProps> = ({ 
  filters, 
  onRemoveFilter, 
  onClearAll,
  onSaveView,
  className = '' 
}) => {
  if (filters.length === 0) return null;

  return (
    <div className={`flex flex-wrap items-center gap-2 p-2 bg-foreground/5 border border-foreground/10 rounded-lg ${className}`}>
      <div className="flex items-center gap-2 text-sm font-medium text-foreground/70 px-2 border-r border-foreground/10">
        <Filter className="w-4 h-4" />
        Filters
      </div>
      
      {filters.map((filter) => (
        <motion.div
          key={filter.id}
          layout
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.8 }}
          className="flex items-center gap-1.5 px-2.5 py-1 bg-background border border-foreground/20 rounded-full text-xs"
        >
          <span className="font-medium text-foreground/60">{filter.label}:</span>
          <span className="text-foreground">{filter.value}</span>
          <button 
            onClick={() => onRemoveFilter(filter.id)}
            className="ml-1 text-foreground/50 hover:text-threat transition-colors"
            aria-label={`Remove filter ${filter.label}`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </motion.div>
      ))}

      <div className="flex items-center gap-2 ml-auto">
        {onSaveView && (
          <button 
            onClick={onSaveView}
            className="flex items-center gap-1.5 px-3 py-1 text-xs font-medium text-primary hover:bg-primary/10 rounded transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            Save View
          </button>
        )}
        <button 
          onClick={onClearAll}
          className="text-xs font-medium text-foreground/60 hover:text-foreground transition-colors px-2 py-1"
        >
          Clear All
        </button>
      </div>
    </div>
  );
};
