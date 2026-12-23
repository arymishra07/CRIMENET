import type { components } from '@/lib/api/generated-types';

type Decision = components['schemas']['Decision'];
const when = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

/** Whether a second officer has to look, or has looked. Nothing is said where none is needed. */
export function SecondState({ state, answer }: { state: Decision['secondOfficer']; answer: Decision['answer'] }) {
  if (state === 'NOT_NEEDED') return null;
  const given = answer as { answer: string; reason: string; by: { name: string }; at: string } | null;
  return (
    <span className="block font-normal">
      {given
        ? `${given.answer === 'CONFIRMED' ? 'Confirmed' : 'Refused'} by a second officer, ${given.by.name}, ${when.format(new Date(given.at))}: ${given.reason}`
        : state === 'WAITING' ? 'Waiting for a second officer. It does not count until then.' : 'No second officer had answered before something newer followed. It does not count.'}
    </span>
  );
}
