/** The time before the upload: what the file says of itself, what an officer stated, and what nobody has explained. */
import { momentsOf, fileLine } from '../times/time-gap.js';
import { timesOf } from '../times/times.service.js';
import { entry, type CheckReader } from './check-reader.js';
import type { CheckState } from './checks.schemas.js';
import type { Answer } from './clashes.js';

const NAME = 'Time before the upload';

export const beforeUpload: CheckReader = {
  async read(file) {
    const { file: own, mark, collections, explanations, lines } = await timesOf(file.id);
    const [state, text]: [CheckState, string] =
      mark.open.length ? ['NEEDS_OFFICER', `${mark.open.map((one) => one.text).join(' ')} Nobody has explained this yet.`]
      : own.state === 'ERROR' ? ['FAILED', 'The times inside the file could not be read.']
      : own.state === 'NOT_READ' ? ['NOT_FINISHED', 'The times inside the file have not been read yet.']
      : mark.state === 'EXPLAINED' ? ['NO_PROBLEM_FOUND', 'An officer has explained what was open about the time before the upload.']
      : ['NO_PROBLEM_FOUND', 'Nothing about the time before the upload is waiting for an explanation.'];
    const [stated] = collections;
    const latest = own.times.flatMap((time) => { const moments = momentsOf(time); return moments ? [{ time, from: moments.from }] : []; }).sort((a, b) => b.from - a.from)[0];
    const explained = mark.open.some(({ code }) => code === 'AFTER_COLLECTION') ? undefined : explanations.find(({ codes }) => codes.includes('AFTER_COLLECTION'));
    const said = { file: file.id, question: 'WHEN_MADE', about: file.id, place: { part: 'TIMES', evidenceFileId: file.id, page: null }, rule: null } as const;
    const answers: Answer[] = stated?.collectedAt && latest ? [
      {
        ...said, id: `${file.id}:own-time:${own.readAt}`, check: 'Times inside the file', says: { made: latest.from }, text: 'The file gives a time of its own.', read: fileLine(latest.time), at: own.readAt, results: [],
        ...(explained && { settled: { by: explained.by.name ?? 'An officer', at: explained.at, reason: explained.explanation } }),
      },
      {
        ...said, id: `${file.id}:collected:${stated.id}`, check: 'What an officer stated', says: { collected: Date.parse(stated.collectedAt) }, text: 'An officer stated when the file was collected.',
        read: lines.find(({ origin }) => origin === 'OFFICER')?.text ?? null, at: stated.at, results: [],
      },
    ] : [];
    return { checks: [entry(file, 'before-upload', NAME, 'TIMES', state, text, { at: own.readAt })], answers };
  },
};
