import { Annotation } from '@langchain/langgraph';
import { z } from 'zod';
import type { PersonChoice } from '../nl-query/cypher-generator.service.js';
import type { NoModel } from '../lib/llm-harness.js';
import type { RetrievedChunk } from './retriever.js';
export type WriteProposal = 
  | { type: 'LinkPersonToEvidence'; personId: string; evidenceFileId: string; relationshipType: 'MENTIONED_IN' | 'ASSOCIATED_WITH'; reasoning: string }
  | { type: 'LinkPersonToPerson'; personAId: string; personBId: string; relationshipType: 'ASSOCIATED_WITH' | 'FAMILY'; reasoning: string }
  | { type: 'LinkPersonToAsset'; personId: string; assetId: string; assetType: 'Phone' | 'BankAccount' | 'Vehicle'; reasoning: string }
  | { type: 'ImportCsv'; evidenceFileId: string; format: 'CDR' | 'TRANSACTION'; summary: any; reasoning: string };

export const WriteProposalSchema = z.union([
  z.object({
    type: z.literal('LinkPersonToEvidence'),
    personId: z.string(),
    evidenceFileId: z.string(),
    relationshipType: z.enum(['MENTIONED_IN', 'ASSOCIATED_WITH']),
    reasoning: z.string().min(1, 'Reasoning is required')
  }),
  z.object({
    type: z.literal('LinkPersonToPerson'),
    personAId: z.string(),
    personBId: z.string(),
    relationshipType: z.enum(['ASSOCIATED_WITH', 'FAMILY']),
    reasoning: z.string().min(1, 'Reasoning is required')
  }),
  z.object({
    type: z.literal('LinkPersonToAsset'),
    personId: z.string(),
    assetId: z.string(),
    assetType: z.enum(['Phone', 'BankAccount', 'Vehicle']),
    reasoning: z.string().min(1, 'Reasoning is required')
  }),
  z.object({
    type: z.literal('ImportCsv'),
    evidenceFileId: z.string(),
    format: z.enum(['CDR', 'TRANSACTION']),
    summary: z.any(),
    reasoning: z.string().min(1, 'Reasoning is required')
  })
]);
export const RagGraphAnnotation = Annotation.Root({
  caseId: Annotation<string>(),
  userId: Annotation<string>(),
  question: Annotation<string>(),
  recentMessages: Annotation<{ role: 'user' | 'assistant'; content: string }[]>(),
  longTermMemories: Annotation<string[]>(),
  
  // Analyzer output
  intent: Annotation<'LOOKUP' | 'NARRATIVE' | 'GRAPH' | 'HYBRID' | 'WRITE' | 'SMALLTALK' | null>(),
  standaloneQuestion: Annotation<string | null>(),
  extractedEntities: Annotation<Record<string, unknown>[]>(),
  /** People the officer picked after being asked which one was meant. */
  chosenPersonIds: Annotation<string[]>(),
  clarificationNeeded: Annotation<string | null>(),
  choices: Annotation<PersonChoice[]>(),
  /** Why no model answers this question; null when one does. */
  withoutModel: Annotation<NoModel | null>(),
  
  // Retrieval output
  ragContext: Annotation<RetrievedChunk[]>(),
  graphFacts: Annotation<string[]>(),
  /** The evidence file behind each graph fact, in the same order. */
  graphFiles: Annotation<(string | null)[]>(),
  hypotheticalDocument: Annotation<string | null>(),
  smallCaseMode: Annotation<boolean>(),
  
  // CRAG output
  ragGrade: Annotation<'CORRECT' | 'AMBIGUOUS' | 'INCORRECT' | null>(),
  ragContextUsed: Annotation<boolean>(),
  correctionRounds: Annotation<number>(),
  
  // Final output
  results: Annotation<Record<string, unknown>[]>(),
  groundednessScore: Annotation<number | null>(),
  
  /** What may happen to a requested change: queued for approval, sent to the chat, or refused. */
  proposals: Annotation<'save' | 'chat-only' | 'none'>(),

  // Legacy write outputs
  writeProposal: Annotation<WriteProposal | null>(),
  proposalStatus: Annotation<'pending' | 'approved' | 'rejected' | null>(),
  /** Who decided; not always the officer who asked. */
  approvedById: Annotation<string | null>(),
});

export type RagGraphState = typeof RagGraphAnnotation.State;
