/** What the owner has switched on, and why a file is not read by the second reader. */
import { loadCasePeople } from '../cases/case-entities.service.js';
import { featuresIn, type SecondReaderFeature } from '../config/claude-models.js';
import { env } from '../env.js';
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import type { Region } from './reader.js';

export const PROVIDER = 'Anthropic';
export const PARTS: Record<SecondReaderFeature, { sendsPicture: boolean }> = { 'fir-fields': { sendsPicture: true }, 'bill-fields': { sendsPicture: false } };
export const REGIONS = ['us', 'global'] as const satisfies Region[];

export const featuresOn = (): SecondReaderFeature[] => featuresIn(env.CLAUDE_FEATURES);

/** In billionths of a US dollar for a calendar month. Null: the owner has written `none`. */
export function monthlyLimit(): bigint | null {
  if (env.CLAUDE_MONTHLY_LIMIT_USD === 'none') return null;
  const [dollars, cents = ''] = env.CLAUDE_MONTHLY_LIMIT_USD.split('.');
  return BigInt(dollars! + cents.padEnd(2, '0')) * 10_000_000n;
}

const REFUSALS = {
  OFF: 'The second reader is switched off for this.',
  NO_KEY: 'The second reader has no key. Set ANTHROPIC_API_KEY.',
  LIMIT_ZERO: 'The spending limit of the second reader is 0, so nothing is asked.',
  PICTURES_OFF: 'The second reader may not be sent pictures. The setting is CLAUDE_SEND_PICTURES.',
  NOTHING_LEAVES: 'No case data may leave the network, so the second reader is not asked.',
  NOT_ROUTINE: 'This case is not marked routine. Its files are never sent outside the network.',
  PROTECTED: 'This case has a person whose name the law protects. Its files are never sent outside the network.',
  NO_APPROVAL: 'The agency\'s written approval for the second reader is not on record.',
} as const;
export type Refusal = keyof typeof REFUSALS;
export const refusalText = (refusal: Refusal): string => REFUSALS[refusal];

export const approvalNow = () => prisma.secondReaderApproval.findFirst({ where: { provider: PROVIDER, withdrawnAt: null }, orderBy: { recordedAt: 'desc' } });

/** What the settings alone refuse, whatever the case. */
export function refusedBySettings(part: SecondReaderFeature): Refusal | null {
  if (!featuresOn().includes(part)) return 'OFF';
  if (!env.ANTHROPIC_API_KEY) return 'NO_KEY';
  if (monthlyLimit() === 0n) return 'LIMIT_ZERO';
  if (PARTS[part].sendsPicture && !env.CLAUDE_SEND_PICTURES) return 'PICTURES_OFF';
  if (env.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS === 'NONE') return 'NOTHING_LEAVES';
  return null;
}

/** Null: this part may be asked about this case. Only routine cases ever pass, also where the setting for other providers allows more. */
export async function refusalFor(part: SecondReaderFeature, caseId: string): Promise<Refusal | null> {
  const refused = refusedBySettings(part);
  if (refused) return refused;
  const found = await prisma.case.findUnique({ where: { id: caseId }, select: { classification: true } });
  if (found?.classification !== 'ROUTINE') return 'NOT_ROUTINE';
  if ((await loadCasePeople(caseId)).protectedIds.size > 0) return 'PROTECTED';
  return (await approvalNow()) ? null : 'NO_APPROVAL';
}

/** The approval a call rests on. Throws in plain words when there is no call to make. */
export async function assertMayAsk(part: SecondReaderFeature, caseId: string) {
  const refused = await refusalFor(part, caseId);
  if (refused) throw AppError.forbidden(403, refusalText(refused));
  const approval = await approvalNow();
  if (!approval) throw AppError.forbidden(403, refusalText('NO_APPROVAL'));
  return approval;
}
