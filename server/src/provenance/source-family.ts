/**
 * Which files count as one source. Versions of one document do, and so do a copy or a part and the file
 * it comes from, once a reviewer has accepted that link. Sharing a form or a letterhead is no such link.
 * Two families are not proof of two independent sources: it only means that no common origin has been
 * confirmed.
 */
import type { SourceRelationshipKind } from '../generated/prisma/client.js';

export interface FamilyMember { id: string; documentId: string }
export interface FamilyLink { fromVersionId: string; toVersionId: string }

/** The family of each version, named after one of its documents. */
export function sourceFamilies(versions: FamilyMember[], accepted: FamilyLink[]): Map<string, string> {
  const parent = new Map<string, string>();
  const rootOf = (id: string): string => {
    let root = id;
    while (parent.has(root)) root = parent.get(root)!;
    return root;
  };
  const documentOf = new Map(versions.map((v) => [v.id, v.documentId]));
  for (const { fromVersionId, toVersionId } of accepted) {
    const [first, second] = [fromVersionId, toVersionId].map((id) => rootOf(documentOf.get(id) ?? id)).sort();
    if (first !== second) parent.set(second!, first!);
  }
  return new Map(versions.map((v) => [v.id, rootOf(v.documentId)]));
}

/** A file that supports, contradicts or cites another one is still a source of its own. */
export const joinsFamily = (kind: SourceRelationshipKind) => kind === 'DUPLICATE_OF' || kind === 'DERIVED_FROM';

/** In these links the first file speaks for or against the other one, so it has to be evidence. */
export const speaks = (kind: SourceRelationshipKind) => kind === 'SUPPORTS' || kind === 'CONTRADICTS';

export interface SourceCount {
  files: number;
  /** Families. There may be fewer sources, because an unknown common origin cannot be counted. */
  atMost: number;
  /** Nothing here records that two sources are independent, so with two or more it is never known. */
  independence: 'ONE_SOURCE' | 'NOT_KNOWN';
  /** Possible copies among these files that nobody has decided on and that would lower the count. */
  undecidedCopies: number;
}

/** `firs`: files that are an FIR or look like one. They add nothing: an FIR is what the case has to prove. */
export function countSources(fileIds: string[], families: Map<string, string>, undecided: FamilyLink[], firs: Set<string> = new Set()): SourceCount {
  const files = new Set(fileIds.filter((id) => !firs.has(id)));
  const atMost = new Set([...files].map((id) => families.get(id))).size;
  const open = undecided.filter(({ fromVersionId: from, toVersionId: to }) => files.has(from) && files.has(to) && families.get(from) !== families.get(to));
  return { files: files.size, atMost, independence: atMost > 1 ? 'NOT_KNOWN' : 'ONE_SOURCE', undecidedCopies: open.length };
}
