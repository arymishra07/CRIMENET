import type { components } from '@/lib/api/generated-types';

const files = (count: number) => `${count} file${count === 1 ? '' : 's'}`;

/** How many separate sources stand behind a result, and why not more. */
export function SourceCount({ count }: { count?: components['schemas']['Finding']['sourceCount'] }) {
  if (!count?.files) return null;
  const { files: total, atMost, undecidedCopies } = count;
  return (
    <p>
      {atMost > 1
        ? `Rests on ${files(total)} from at most ${atMost} separate sources.${total > atMost ? ' Versions, copies and parts of one document are counted once.' : ''} It is not known whether these sources are independent of each other.`
        : total > 1
          ? `Rests on ${files(total)} that count as one source, because they are versions, copies or parts of one document.`
          : 'Rests on 1 file, so on one source.'}
      {undecidedCopies > 0 && ` ${undecidedCopies === 1 ? 'A possible copy' : `${undecidedCopies} possible copies`} among them still ${undecidedCopies === 1 ? 'needs' : 'need'} a decision, so there may be fewer sources.`}
    </p>
  );
}
