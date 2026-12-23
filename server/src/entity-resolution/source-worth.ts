import { SourceReliabilityTier } from '../generated/prisma/client.js';

export interface Worth {
  reliability: SourceReliabilityTier;
  confidenceScore: number;
}

/** A labelled field says what it is, so it is worth more than the same thing spotted in prose. */
const FROM_FORM: Worth = { reliability: SourceReliabilityTier.MEDIUM, confidenceScore: 0.8 };
/** Anyone can type anything into a profile. */
const FROM_SOCIAL_MEDIA: Worth = { reliability: SourceReliabilityTier.LOW, confidenceScore: 0.4 };
/** Spotted in running text by the extractor. No reader has agreed with it yet. */
const FROM_PROSE: Worth = { reliability: SourceReliabilityTier.UNVERIFIED, confidenceScore: 0.5 };

export interface FileType {
  sourceType: string | null;
  suggestedSourceType: string | null;
}

/** What a claim read from this file is worth before anyone has checked it. */
export function worthOf(file: FileType | null | undefined, from: 'field' | 'prose'): Worth {
  if ((file?.sourceType ?? file?.suggestedSourceType) === 'SOCIAL_MEDIA') return FROM_SOCIAL_MEDIA;
  return from === 'field' ? FROM_FORM : FROM_PROSE;
}
