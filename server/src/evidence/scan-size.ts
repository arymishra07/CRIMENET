/**
 * What the scanner's own size limit means for its answer. ClamAV skips a file above `MaxFileSize` and answers "OK" as
 * if it had looked, and it cannot take 2 GB or more at all. So an OK for a file above the limit counts for nothing.
 */
import { env } from '../env.js';
import type { Verdict } from './virus-scan.js';

export const scannerMaxBytes = (): number => env.CLAMAV_MAX_MB * 1024 * 1024;

export const tooLargeForScanner = (bytes: number | bigint): boolean => Number(bytes) > scannerMaxBytes();

export const TOO_LARGE: Verdict = {
  state: 'TOO_LARGE_FOR_SCANNER',
  engine: null,
  details: 'The file is larger than the virus scanner takes, so it was not scanned',
};

/** Only something that was found stands for a file of any size. */
export const verdictForSize = (verdict: Verdict, bytes: number | bigint): Verdict =>
  tooLargeForScanner(bytes) && verdict.state !== 'QUARANTINED' ? TOO_LARGE : verdict;
