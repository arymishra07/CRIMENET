import { describe, expect, it } from 'bun:test';
import { countSources, joinsFamily, sourceFamilies } from './source-family.js';

const FILES = ['copy-1', 'copy-2', 'copy-3', 'reply'];
const link = (fromVersionId: string, toVersionId: string) => ({ fromVersionId, toVersionId });
const count = (accepted: ReturnType<typeof link>[], undecided: ReturnType<typeof link>[] = [], files = FILES) => {
  const families = sourceFamilies(FILES.map((id) => ({ id, documentId: id })), accepted);
  return countSources(files, families, undecided);
};

describe('how many sources stand behind a finding', () => {
  it('counts three copies once beside one other source, and does not call the two independent', () => {
    expect(count([link('copy-2', 'copy-1'), link('copy-3', 'copy-2')])).toEqual({ files: 4, atMost: 2, independence: 'NOT_KNOWN', undecidedCopies: 0 });
  });

  it('counts one source as one, with nothing to be independent of', () => {
    const copies = FILES.slice(0, 3);
    expect(count([link('copy-2', 'copy-1'), link('copy-3', 'copy-1')], [], copies)).toEqual({ files: 3, atMost: 1, independence: 'ONE_SOURCE', undecidedCopies: 0 });
    expect(count([], [], ['reply', 'reply'])).toMatchObject({ files: 1, atMost: 1, independence: 'ONE_SOURCE' });
  });

  it('says when a possible copy among them waits for a decision', () => {
    expect(count([], [link('copy-2', 'copy-1')])).toMatchObject({ atMost: 4, independence: 'NOT_KNOWN', undecidedCopies: 1 });
    expect(count([], [link('copy-2', 'copy-1')], ['copy-1', 'reply'])).toMatchObject({ undecidedCopies: 0 });
    // Joined already by another way round.
    expect(count([link('copy-2', 'copy-1'), link('copy-3', 'copy-1')], [link('copy-3', 'copy-2')])).toMatchObject({ undecidedCopies: 0 });
  });

  it('joins copies and parts only: a file that supports, contradicts or cites another is a source of its own', () => {
    expect(['DUPLICATE_OF', 'DERIVED_FROM', 'SUPPORTS', 'CONTRADICTS', 'CITES'].map((kind) => joinsFamily(kind as 'CITES'))).toEqual([true, true, false, false, false]);
  });
});
