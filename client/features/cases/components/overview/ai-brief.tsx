'use client';

import React from 'react';
import { Sparkles } from 'lucide-react';
import { Note, Panel } from '../states';

/** No stored brief exists and the server has no endpoint that writes one. */
export function AIBrief() {
  return (
    <Panel title="AI case brief" icon={<Sparkles className="w-4 h-4 text-primary" />}>
      <Note>A written case brief is not available yet. Use “Ask about this case” to question this case&apos;s records.</Note>
    </Panel>
  );
}
