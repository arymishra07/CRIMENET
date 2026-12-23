/** What the endpoints about the protection of a person take and give. */
import { z } from 'zod';
import { PersonSensitivity } from '../generated/prisma/enums.js';
import '../openapi/setup.js';

const standing = {
  sensitivity: z.enum(PersonSensitivity),
  under18: z.boolean(),
};

export const protectionBodySchema = z.object({
  ...standing,
  /** How many decisions the officer has seen. Another number means that somebody else decided in the meantime. */
  version: z.number().int().min(0),
  /** Needed to take protection away or to put another kind in its place. */
  reason: z.string().trim().max(1000).optional(),
}).strict();
export type ProtectionBody = z.infer<typeof protectionBodySchema>;

export const protectionViewSchema = z.object({
  caseId: z.string(),
  ...standing,
  version: z.number().int(),
  /** Another case hides this person as well, whatever is decided here. */
  elsewhere: z.boolean(),
  /** Nobody marked this record: it has the name of a protected person of the case. */
  sameName: z.boolean(),
  /** The sections of the case that are a sexual offence. */
  sections: z.array(z.string()),
  mayChange: z.boolean(),
  mayTakeAway: z.boolean(),
  history: z.array(z.object({
    id: z.string(), at: z.iso.datetime(), from: z.object(standing), to: z.object(standing), origin: z.enum(['OFFICER', 'PROGRAM']),
    by: z.string().nullable(), reason: z.string().nullable(), sections: z.array(z.string()),
  })),
}).openapi('PersonProtection');
export type ProtectionView = z.infer<typeof protectionViewSchema>;

export const unmaskBodySchema = z.object({
  /** The entry of the person in the case. The case and the person are taken from it. */
  personCaseId: z.string().min(1).max(64),
  personId: z.string().min(1).max(64).optional(),
  reason: z.string().trim().min(10, 'Say in at least 10 letters why you need to see the name.').max(1000),
  /** The order or the document that allows it. */
  authorisation: z.string().trim().max(500).optional(),
});
