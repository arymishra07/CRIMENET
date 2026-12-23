import type { ExtractedRelation } from './ner-client.service.js';

/**
 * Wraps and standardizes relation triples extracted from the NER service.
 */
export function processExtractedRelations(rawRelations: ExtractedRelation[]) {
  return rawRelations.map((rel) => ({
    subject: rel.subject.trim(),
    predicate: rel.predicate.trim().toLowerCase(),
    object: rel.object.trim(),
    confidence: rel.confidence,
    evidenceSpan: rel.evidenceSpan
  }));
}
