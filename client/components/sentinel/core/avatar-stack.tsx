import React from 'react';
import { motion } from 'motion/react';

export interface SubjectAvatar {
  id: string;
  name: string;
  imageUrl?: string;
  initials: string;
}

export interface AvatarStackProps {
  subjects: SubjectAvatar[];
  maxCount?: number;
  className?: string;
}

export const AvatarStack: React.FC<AvatarStackProps> = ({ subjects, maxCount = 4, className = '' }) => {
  const visibleSubjects = subjects.slice(0, maxCount);
  const remainingCount = subjects.length - maxCount;

  return (
    <div className={`flex items-center -space-x-3 ${className}`}>
      {visibleSubjects.map((subject, index) => (
        <motion.div
          key={subject.id}
          initial={{ opacity: 0, x: -10 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ delay: index * 0.1 }}
          className="relative rounded-full border-2 border-background w-10 h-10 flex items-center justify-center bg-foreground/10 text-foreground text-sm font-semibold overflow-hidden shadow-sm hover:z-10 focus:z-10"
          title={subject.name}
        >
          {subject.imageUrl ? (
            <img src={subject.imageUrl} alt={subject.name} className="w-full h-full object-cover" />
          ) : (
            <span>{subject.initials}</span>
          )}
        </motion.div>
      ))}
      {remainingCount > 0 && (
        <motion.div 
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          className="relative z-0 rounded-full border-2 border-background w-10 h-10 flex items-center justify-center bg-foreground/5 text-foreground/70 text-xs font-semibold shadow-sm"
        >
          +{remainingCount}
        </motion.div>
      )}
    </div>
  );
};
