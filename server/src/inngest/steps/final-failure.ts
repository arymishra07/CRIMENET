import { NonRetriableError } from 'inngest';
import { AppError } from '../../types/app-error.js';

/** The file itself is refused: damaged, locked, too large, or of a kind this server cannot open. */
const ABOUT_THE_FILE = [400, 413, 415, 422, 423];

/** The error as the job runner should see it: one that a second try cannot change ends the job at once. */
export const finalIfAboutTheFile = (error: unknown): unknown =>
  error instanceof AppError && ABOUT_THE_FILE.includes(error.statusCode) ? new NonRetriableError(error.message, { cause: error }) : error;
