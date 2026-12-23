/** What the endpoints for links between files take and give. */
import { z } from 'zod';
import '../openapi/setup.js';
import { SourceRelationshipKind } from '../generated/prisma/client.js';
import { reviewSchema } from './provenance.schemas.js';

const fileId = z.string().trim().min(1).max(100);
export const sourceLinkBodySchema = z.strictObject({
  /** The copy, the part, or the file that supports, contradicts or cites the other one. */
  fromFileId: fileId,
  toFileId: fileId,
  kind: z.enum(SourceRelationshipKind),
  reason: z.string().trim().min(1, 'Say why these files belong together.').max(2000),
}).refine((body) => body.fromFileId !== body.toFileId, 'A file cannot be linked to itself.');

const fileSchema = z.object({ id: z.string(), fileName: z.string(), uploadedAt: z.string(), kind: z.enum(['FIR', 'FIR_SUSPECTED', 'EVIDENCE']) });

/** Why the server proposed a copy. The numbers are as written in the files. */
const likenessSchema = z.object({
  how: z.enum(['TEXT', 'PICTURE']),
  same: z.boolean(),
  onlyInFrom: z.array(z.string()),
  onlyInTo: z.array(z.string()),
});

export const sourceLinkSchema = z.object({
  id: z.string(),
  kind: z.enum(SourceRelationshipKind),
  /** By the newest decision. Without one, or when that asks for more, the link is only a candidate. */
  state: z.enum(['CANDIDATE', 'ACCEPTED', 'DISMISSED']),
  from: fileSchema,
  to: fileSchema,
  proposed: z.object({
    /** Null: the server proposed it. */
    by: z.object({ id: z.string(), name: z.string() }).nullable(),
    at: z.string(),
    reason: z.string().nullable(),
    likeness: likenessSchema.nullable(),
  }),
  reviews: z.array(reviewSchema),
}).openapi('SourceLink');

export const sourceLinksSchema = z.object({
  links: z.array(sourceLinkSchema),
  /** Files nobody has looked for copies of: tables, short texts, and files read before this was done. Also those with pages nobody could read. */
  notCompared: z.array(z.object({ id: z.string(), fileName: z.string() })),
  /** Whether the graph holds the accepted links. This list is complete either way. */
  graph: z.enum(['UP_TO_DATE', 'NOT_UP_TO_DATE']),
}).openapi('SourceLinks');

export type SourceLinkView = z.infer<typeof sourceLinkSchema>;
export type SourceLinksView = z.infer<typeof sourceLinksSchema>;
export type Likeness = z.infer<typeof likenessSchema>;
