/** What a forensic expert sends, and what the file page shows. */
import { z } from 'zod';
import '../../openapi/setup.js';

export const opinionBody = z.strictObject({ opinion: z.string().trim().min(10, 'Write the opinion, in at least 10 letters.').max(5000) });

export const opinionView = z.object({
  id: z.string(),
  opinion: z.string(),
  author: z.string(),
  writtenAt: z.string(),
}).openapi('ExpertOpinion');
export type OpinionView = z.infer<typeof opinionView>;
