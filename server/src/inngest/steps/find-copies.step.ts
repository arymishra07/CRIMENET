import { findCopies } from '../../evidence/find-copies.service.js';
import { logger } from '../../utils/logger.js';
import { runStage } from './run-stage.js';

/** The last stage of a file. When it fails, the file is still read; it is then listed as not compared. */
export async function findCopiesStep({ step, evidenceFileId, caseId }: { step: any; evidenceFileId: string; caseId: string }): Promise<void> {
  try {
    await runStage(step, 'FIND_COPIES', evidenceFileId, () => findCopies(caseId, evidenceFileId));
  } catch (error) {
    logger.warn({ evidenceFileId, error: error instanceof Error ? error.message : 'unknown' }, 'The file could not be compared with the others');
  }
}
