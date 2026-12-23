/** An approved package given to a public prosecutor, as the officers of the case and as the prosecutor see it. */
import { z } from 'zod';
import '../openapi/setup.js';

/** The longest time a package can be given for. After it, somebody has to decide again. */
export const LONGEST_RELEASE_DAYS = 90;

const reason = z.string().trim().min(10, 'Give the reason in a few words, at least 10 letters.').max(1000);

export const releaseBody = z.strictObject({
  prosecutorId: z.string().min(1),
  until: z.iso.datetime({ offset: true, error: 'Give the end with its offset, such as 2026-12-31T18:00+05:30' }),
  reason,
}).refine(({ until }) => Date.parse(until) > Date.now(), 'The end has to be in the future.')
  .refine(({ until }) => Date.parse(until) <= Date.now() + LONGEST_RELEASE_DAYS * 86_400_000, `A package can be released for ${LONGEST_RELEASE_DAYS} days at most.`);
export type ReleaseBody = z.infer<typeof releaseBody>;

export const withdrawReleaseBody = z.strictObject({ reason });

const text = z.string().nullable();
export const caseReleases = z.object({
  prosecutors: z.array(z.object({ id: z.string(), name: z.string() })),
  releases: z.array(z.object({
    id: z.string(),
    exportId: z.string(),
    releasedTo: z.string(),
    releasedBy: z.string(),
    releasedAt: z.string(),
    until: z.string(),
    reason: z.string(),
    sha256: z.string(),
    withdrawnBy: text,
    withdrawnReason: text,
    /** Whether the prosecutor can still open it. */
    open: z.boolean(),
  })),
}).openapi('CaseReleases');
export type CaseReleases = z.infer<typeof caseReleases>;

export const releasedPackage = z.object({
  id: z.string(),
  caseNumber: z.string(),
  releasedBy: z.string(),
  releasedAt: z.string(),
  until: z.string(),
  reason: z.string(),
  sha256: z.string(),
  /** False: something it rests on has changed since. The officer who released it has to make a new one. */
  canOpen: z.boolean(),
}).openapi('ReleasedPackage');
export type ReleasedPackageView = z.infer<typeof releasedPackage>;
