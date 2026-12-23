import { describe, expect, it, mock } from 'bun:test';

let filters: unknown[] = [];
mock.module('../providers/vector-store.factory.js', () => ({
  getFaceStore: () => ({
    query: async (_ns: string, request: { filter?: unknown }) => {
      filters.push(request.filter);
      return [];
    },
  }),
}));

const { searchFacesScoped } = await import('./face-vector.service.js');

describe('face search scope', () => {
  it('limits the query to the station for every role that names one', async () => {
    filters = [];
    await searchFacesScoped([1, 0], 'INSPECTOR', 's1');
    await searchFacesScoped([1, 0], 'SUPERVISOR', 's1');
    expect(filters).toEqual([{ policeStationId: { $eq: 's1' } }, { policeStationId: { $eq: 's1' } }]);
  });
});
