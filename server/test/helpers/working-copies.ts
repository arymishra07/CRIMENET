/** Stand-ins for a file store without a store: every reader gets these bytes, as if its working copy had been compared. */
import { AppError } from '../../src/types/app-error.js';

type Copies = typeof import('../../src/evidence/copies/working-copy.js');

export function workingCopies(bytes: (id: string) => Buffer | Promise<Buffer> = () => Buffer.from('x')): Copies {
  const use: Copies['withWorkingCopy'] = (id, work) => work({ storageKey: `working/${id}/copy`, sha256: 'a'.repeat(64) });
  return {
    readWorkingCopy: async (id) => bytes(id), withWorkingCopy: use, withRecording: use,
    originalOf: async ({ storageKey }) => ({ storageKey, from: 'ORIGINAL' }), isStoredTwice: () => true, throwAway: async () => false,
    compareWorkingCopy: async () => 'MATCH',
    isAboutTheFile: (error): error is AppError => error instanceof AppError && error.statusCode < 500,
  };
}

const awayNow = (): never => { throw new Error('This test has no file store'); };
const away = async () => awayNow();
/** For modules that only have to load. Give the functions a test needs beside it. */
export const noStore = { uploadStream: away, downloadStream: away, downloadAsBuffer: away, downloadRange: awayNow, getPresignedDownloadUrl: away, removeStored: away };
/** What the reader is told when neither the copy nor the original is what was received. */
export const otherBytes = (): never => { throw AppError.unprocessable(422, 'The stored file no longer matches the fingerprint taken when it was received, so it was not read.'); };
/** The table of copies as it is for a file that was stored before there was one. */
export const noCopies = {
  findMany: async () => [], findUnique: async () => null, count: async () => 0,
  create: async () => ({}), createMany: async () => ({ count: 1 }), updateMany: async () => ({ count: 0 }), update: async () => ({}),
};
