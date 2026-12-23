'use client';

import { useQuery } from '@tanstack/react-query';
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select';
import { apiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';
import { firLabel } from '../lib/format';

interface CaseChoices {
  data: { id: string; firNumber: string; firYear: number | null }[];
  total: number;
}

/** The cases the officer may open. The analysis screens work on one at a time. */
export function CasePicker({ value, onChange }: { value: string; onChange: (caseId: string) => void }) {
  const { data, isPending, error } = useQuery({
    queryKey: ['cases', 'picker'],
    queryFn: async () => {
      const result = (await apiClient.GET('/api/cases', {
        params: { query: { pageSize: 100 } },
        headers: INLINE_ERRORS,
      })) as ApiResult;
      return unwrap<CaseChoices>(result, (page) => Array.isArray(page.data));
    },
    retry: false,
  });

  if (isPending) return <p role="status">Loading your cases...</p>;
  if (error) return <p role="alert" className="text-destructive">Could not load your cases: {error.message}</p>;
  if (data.data.length === 0) return <p>You have no cases to open.</p>;

  return (
    <div className="space-y-1">
      <NativeSelect aria-label="Case" value={value} onChange={(event) => onChange(event.target.value)}>
        <NativeSelectOption value="">Choose a case...</NativeSelectOption>
        {value && !data.data.some((row) => row.id === value) && <NativeSelectOption value={value}>The case you came from</NativeSelectOption>}
        {data.data.map((row) => (
          <NativeSelectOption key={row.id} value={row.id}>
            {firLabel(row.firNumber, row.firYear)}
          </NativeSelectOption>
        ))}
      </NativeSelect>
      {data.total > data.data.length && (
        <p className="text-xs text-muted-foreground">
          Showing {data.data.length} of {data.total} cases.
        </p>
      )}
    </div>
  );
}
