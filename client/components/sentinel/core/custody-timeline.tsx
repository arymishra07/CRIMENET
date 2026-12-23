import React from 'react';
import { motion } from 'motion/react';

export interface TimelineEvent {
  id: string;
  timestamp: string;
  action: string;
  actor?: string;
  details?: string;
}

export interface CustodyTimelineProps {
  events: TimelineEvent[];
  className?: string;
}

export const CustodyTimeline: React.FC<CustodyTimelineProps> = ({ events, className = '' }) => {
  return (
    <div className={`relative pl-4 space-y-6 border-l-2 border-foreground/20 ${className}`}>
      {events.map((event, index) => (
        <motion.div 
          key={event.id}
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: index * 0.1 }}
          className="relative"
        >
          <div className="absolute -left-[21px] top-1.5 w-2.5 h-2.5 rounded-full bg-primary ring-4 ring-background" />
          <div className="flex flex-col gap-1">
            <div className="flex items-baseline gap-2">
              <span className="text-sm font-semibold text-foreground">{event.action}</span>
              <span className="text-xs font-mono text-foreground/50">{event.timestamp}</span>
            </div>
            {event.actor && (
              <div className="text-xs text-foreground/70">
                By <span className="font-medium text-foreground/90">{event.actor}</span>
              </div>
            )}
            {event.details && (
              <div className="mt-1 text-sm text-foreground/80 bg-foreground/5 p-2 rounded border border-foreground/10">
                {event.details}
              </div>
            )}
          </div>
        </motion.div>
      ))}
    </div>
  );
};
