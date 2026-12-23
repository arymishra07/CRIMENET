import type { WriteProposal } from './types';

/** A proposed graph change as a sentence, using names rather than record ids. */
export function describeChange(proposal: WriteProposal | undefined, names: Record<string, string> = {}): string {
  if (!proposal) return 'A change to the case graph.';
  const name = (id: string | undefined, kind: string) => (id && names[id]) || kind;

  if (proposal.type === 'LinkPersonToPerson') {
    const tie = proposal.relationshipType === 'FAMILY' ? 'family' : 'associates';
    return `Record ${name(proposal.personAId, 'a person')} and ${name(proposal.personBId, 'a person')} as ${tie}.`;
  }
  if (proposal.type === 'LinkPersonToEvidence') {
    return `Record that ${name(proposal.personId, 'a person')} appears in ${name(proposal.evidenceFileId, 'a file')}.`;
  }
  if (proposal.type === 'LinkPersonToAsset') {
    return `Record that ${name(proposal.personId, 'a person')} holds ${name(proposal.assetId, 'an asset')}.`;
  }
  return `Import ${proposal.format} records from ${name(proposal.evidenceFileId, 'a file')}.`;
}
