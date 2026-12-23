import { useQuery } from '@tanstack/react-query';
import type { components } from '@/lib/api/generated-types';
import { read } from '@/lib/api/send';

export type ReleasedPackage = components['schemas']['ReleasedPackage'];

export const releasedDownloadUrl = (id: string) => `/api/released-packages/${encodeURIComponent(id)}/download`;

export const useReleasedPackages = () => useQuery({
  queryKey: ['released-packages'],
  queryFn: () => read<ReleasedPackage[]>('/api/released-packages', {}, Array.isArray),
  retry: false,
  // A release can end or be withdrawn at any time.
  staleTime: 0,
});
