import { beforeEach, describe, expect, it, mock } from 'bun:test';

let neighbours: { id: string; score: number }[] = [];
let gallery: { id: string; person: { id: string; fullName: string; isMinor: boolean; mergedIntoId: string | null } }[] = [];
let galleryWhere: Record<string, unknown> | undefined;
let refused: { personId: string }[] = [];
let sensitive: string[] = [];

mock.module('../vector-search/face-vector.service.js', () => ({
  searchFacesScoped: async () => ({ matches: neighbours }),
}));
mock.module('../lib/db.js', () => ({
  default: {
    faceEmbedding: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        galleryWhere = args.where;
        return gallery;
      },
    },
    rejectedFacePair: { findMany: async () => refused },
  },
}));
mock.module('../people/people.access.js', () => ({
  notToBeNamed: async (ids: string[]) => new Map(ids.filter((id) => sensitive.includes(id)).map((id) => [id, id])),
}));

const { matchFace } = await import('./face-match.service.js');

const face = (id: string, personId: string, extra: { isMinor?: boolean; mergedIntoId?: string } = {}) => ({
  id,
  person: {
    id: personId,
    fullName: `Name of ${personId}`,
    isMinor: extra.isMinor ?? false,
    mergedIntoId: extra.mergedIntoId ?? null,
  },
});
const names = async () => (await matchFace([1, 0], 'INSPECTOR', 'station-1', 'probe')).map((c) => c.person.id);

beforeEach(() => {
  neighbours = [{ id: 'probe', score: 1 }, { id: 'f1', score: 0.8 }, { id: 'f2', score: 0.5 }];
  gallery = [face('f1', 'a'), face('f2', 'b')];
  refused = [];
  sensitive = [];
  galleryWhere = undefined;
});

describe('matchFace', () => {
  it('suggests the closest confirmed people, best first', async () => {
    expect(await names()).toEqual(['a', 'b']);
  });

  it('takes only confirmed faces as the gallery', async () => {
    await names();
    expect(galleryWhere).toMatchObject({ status: 'CONFIRMED', personId: { not: null } });
  });

  it('offers nobody below the similarity threshold', async () => {
    neighbours = [{ id: 'f1', score: 0.2 }];
    expect(await names()).toEqual([]);
  });

  it('never offers a person this face was said not to be', async () => {
    refused = [{ personId: 'a' }];
    expect(await names()).toEqual(['b']);
  });

  it('never puts forward a child, a sensitive record or a merged one', async () => {
    gallery = [face('f1', 'a', { isMinor: true }), face('f2', 'b')];
    sensitive = ['b'];
    expect(await names()).toEqual([]);
    sensitive = [];
    gallery = [face('f1', 'a', { mergedIntoId: 'b' })];
    expect(await names()).toEqual([]);
  });
});
