/**
 * proposeLink Tool — safe write proposal via the agent pipeline.
 *
 * SECURITY INVARIANTS:
 * - Only accepts IDs that have been verified to belong to the case via prior
 *   grounding tool calls (person must have a PersonCase record for this caseId).
 * - Writes go to Postgres outbox first (P15 pattern); Neo4j is updated by the
 *   outbox relay after human approval.
 * - The LLM can only name relationship types from the allowlist.
 */

import { z } from 'zod';
import prisma from '../../lib/db.js';
import { AppError } from '../../types/app-error.js';
import { caseAssets } from '../../nl-query/case-assets.js';

// Relationship types the LLM is allowed to propose.
const ALLOWED_PERSON_PERSON_RELS = ['ASSOCIATED_WITH', 'FAMILY'] as const;
const ALLOWED_PERSON_EVIDENCE_RELS = ['MENTIONED_IN', 'ASSOCIATED_WITH'] as const;

export const ProposeLinkSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('LinkPersonToPerson'),
    personAId: z.string().cuid('personAId must be a valid CUID'),
    personBId: z.string().cuid('personBId must be a valid CUID'),
    relationshipType: z.enum(ALLOWED_PERSON_PERSON_RELS),
    reasoning: z.string().min(10, 'Reasoning must be at least 10 characters'),
  }),
  z.object({
    type: z.literal('LinkPersonToEvidence'),
    personId: z.string().cuid(),
    evidenceFileId: z.string().min(1).max(64),
    relationshipType: z.enum(ALLOWED_PERSON_EVIDENCE_RELS),
    reasoning: z.string().min(10),
  }),
  z.object({
    type: z.literal('LinkPersonToAsset'),
    personId: z.string().cuid(),
    assetId: z.string().cuid(),
    assetType: z.enum(['Phone', 'BankAccount', 'Vehicle']),
    reasoning: z.string().min(10),
  }),
]);

export type ProposeLinkInput = z.infer<typeof ProposeLinkSchema>;

/**
 * Verifies that a person ID belongs to the given case.
 * Throws AppError.forbidden if the person is not in the case.
 */
async function assertPersonInCase(personId: string, caseId: string): Promise<void> {
  const link = await prisma.personCase.findFirst({
    where: { personId, caseId },
    select: { id: true },
  });
  if (!link) {
    throw AppError.forbidden(
      403,
      `Person ${personId} is not associated with case ${caseId}. ` +
      `Only persons already in this case can be linked.`,
    );
  }
}

/**
 * Verifies that an evidence file belongs to the given case.
 */
async function assertEvidenceInCase(evidenceFileId: string, caseId: string): Promise<void> {
  const ev = await prisma.evidenceFile.findFirst({
    where: { id: evidenceFileId, caseId },
    select: { id: true },
  });
  if (!ev) {
    throw AppError.forbidden(
      403,
      `EvidenceFile ${evidenceFileId} is not associated with case ${caseId}.`,
    );
  }
}

async function assertAssetInCase(assetId: string, caseId: string): Promise<void> {
  if (!(await caseAssets(caseId)).some((asset) => asset.id === assetId)) {
    throw AppError.forbidden(403, `That phone, account or vehicle does not appear in case ${caseId}.`);
  }
}

/**
 * Validates the proposal and returns it (validated); the LangGraph interrupt
 * mechanism will present it to the human approver.
 *
 * This does NOT execute the write — execution happens in executeGraphWriteProposal
 * after the human approves.
 */
export async function validateProposeLinkInput(
  input: ProposeLinkInput,
  caseId: string,
): Promise<ProposeLinkInput> {
  const validated = ProposeLinkSchema.parse(input);

  switch (validated.type) {
    case 'LinkPersonToPerson':
      await assertPersonInCase(validated.personAId, caseId);
      await assertPersonInCase(validated.personBId, caseId);
      break;

    case 'LinkPersonToEvidence':
      await assertPersonInCase(validated.personId, caseId);
      await assertEvidenceInCase(validated.evidenceFileId, caseId);
      break;

    case 'LinkPersonToAsset':
      await assertPersonInCase(validated.personId, caseId);
      await assertAssetInCase(validated.assetId, caseId);
      break;
  }

  return validated;
}
