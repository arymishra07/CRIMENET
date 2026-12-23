/** Reference lists the new-case form chooses from. */
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { AppError } from '@/lib/api/error';

export interface StationOption {
  id: string;
  name: string;
  district?: string | null;
}

export interface OffenceOption {
  id: string;
  code: string;
  act: string;
  title: string;
}

export function useStationOptions() {
  return useQuery({
    queryKey: ['police-stations', 'all'],
    queryFn: async () => {
      const stations: StationOption[] = [];
      let totalPages = 1;
      for (let page = 1; page <= totalPages; page += 1) {
        const { data, error, response } = await apiClient.GET('/api/police-stations', {
          params: { query: { page, pageSize: 100 } },
          headers: INLINE_ERRORS,
        });
        if (error || !Array.isArray(data?.data?.data)) {
          throw new AppError(error?.message || 'Police stations could not be loaded.', response.status);
        }
        stations.push(...data.data.data);
        totalPages = data.data.totalPages;
      }
      return stations;
    },
    retry: false,
  });
}

/** The server returns at most 50 sections per search. */
export function useOffenceOptions(search: string) {
  return useQuery({
    queryKey: ['offences', search],
    queryFn: async () => {
      const { data, error, response } = await apiClient.GET('/api/offences', {
        params: { query: search ? { query: search } : {} },
        headers: INLINE_ERRORS,
      });
      if (error || !Array.isArray(data?.data)) {
        throw new AppError(error?.message || 'Offence sections could not be loaded.', response.status);
      }
      return data.data as OffenceOption[];
    },
    retry: false,
  });
}
