/** Which earlier versions the current one is measured against, and where there is nothing to compare. */
export const BASELINES = {
  /** The last commit before the work on evidence began. It read pages and the police form, stored files and checked access. */
  before: { commit: '5854cce', title: 'before the evidence work' },
  /** The first commit with exact amounts. Its rules get what the current document service read. */
  firstAmounts: { commit: '66ad3d1', title: 'first version with amounts' },
} as const;

/** Compared by the text of their files: where nothing changed since the first version, a second run would only repeat the first. */
export const UNCHANGED_SINCE: Array<{ what: string; areas: string[]; commit: string; files: string[] }> = [
  { what: 'signatures', areas: ['signatures'], commit: 'b407f51', files: ['document-analysis-service/signature_check.py', 'document-analysis-service/signatures.py'] },
  { what: 'copies', areas: ['copies'], commit: '862bce2', files: ['server/src/evidence/near-copies.ts', 'document-analysis-service/fingerprint.py'] },
  {
    what: 'recordings', areas: ['recordings', 'frames in videos'], commit: 'c830b10',
    files: ['document-analysis-service/media.py', 'document-analysis-service/media_tools.py', 'document-analysis-service/media_pictures.py', 'document-analysis-service/media_sandbox.py', 'server/src/evidence/media/frame-match.ts'],
  },
];
