// @ts-nocheck
'use client';

import React from 'react';
import { CasesWorkbench } from '@/features/cases/components/workbench';

export default function CasesPage() {
  return (
    <div className="flex flex-col gap-6 p-4 md:p-8 w-full max-w-7xl mx-auto">
      <CasesWorkbench />
    </div>
  );
}
