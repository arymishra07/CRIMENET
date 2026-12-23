/**
 * Feeds the form of an upload to its reader. The browser can go away half way, and a program can send a form that stops
 * before its end. Then the file being read is given up at once: without this the request would wait for ever, and an
 * error that nobody listens to ends the whole server.
 */
import type { Request } from 'express';
import type { Busboy } from 'busboy';
import { AppError } from '../types/app-error.js';

export const BROKEN_OFF = 'The upload broke off before the whole file had arrived. Send it again.';

/** Whether a file could not be read to its end because the form stopped. The reader of forms says it in these words. */
export const isBrokenOff = (error: unknown): boolean => error instanceof Error && [BROKEN_OFF, 'Unexpected end of file', 'Unexpected end of form'].includes(error.message);

/** Ends when the whole form has been read; rejects when it was cut off or is no form. Call it after the listeners are set. */
export function readForm(req: Request, form: Busboy): Promise<void> {
  // Who reads the file hears of the end through the stream itself. This one is for a file that nobody reads.
  form.on('file', (_name, stream) => stream.on('error', () => {}));
  return new Promise((resolve, reject) => {
    const giveUp = () => {
      const reason = AppError.badRequest(400, BROKEN_OFF);
      form.destroy(reason);
      reject(reason);
    };
    form.on('finish', resolve);
    form.on('error', () => {
      req.unpipe(form);
      // The rest is read and dropped, because a browser only listens after it has sent everything.
      req.resume();
      giveUp();
    });
    req.on('error', giveUp);
    req.on('close', () => { if (!req.complete) giveUp(); });
    req.pipe(form);
  });
}
