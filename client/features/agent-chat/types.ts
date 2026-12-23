export interface WriteProposal {
  type: string;
  personId?: string;
  evidenceFileId?: string;
  personAId?: string;
  personBId?: string;
  assetId?: string;
  assetType?: string;
  relationshipType?: string;
  reasoning: string;
  format?: string;
}

/** A passage an answer cites. */
export interface AnswerSource {
  label: string;
  chunkId: string;
  evidenceFileId: string | null;
  fileName: string | null;
  page: number | null;
  /** What to call it when it comes from an FIR; null on evidence. */
  fir?: string | null;
  text: string;
}

/** One of several people a name in the question fits. */
export interface PersonChoice {
  personId: string;
  label: string;
}

/** A question, with the people already picked for the names in it. */
export interface AskedQuestion {
  question: string;
  personIds: string[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'agent';
  content: string;
  isError?: boolean;
  sources?: AnswerSource[];
  /** Share of the answer its sources support; null when that could not be checked. */
  groundednessScore?: number | null;
  attachment?: string;
  /** Unset until the server has answered. LOST: it answered with an error, which may have come before or after the file was kept. */
  attached?: 'ADDED' | 'LOST';
  /** Who the officer may have meant, and the question to ask again once they say. */
  choices?: PersonChoice[];
  asked?: AskedQuestion;
  isPendingApproval?: boolean;
  proposal?: WriteProposal;
  proposalType?: string;
  resolvedNames?: Record<string, string>;
}
