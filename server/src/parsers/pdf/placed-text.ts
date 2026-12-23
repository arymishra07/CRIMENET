/** The words of one reading of a page as lines of text, with the way back from the text to the words. */
import type { WordPlace } from '../../evidence/source-place.js';

/** `confidence` is that of the picture reader, 0 to 1. A letter the file does not name is "\uFFFD". */
export interface ReadWord extends WordPlace { confidence?: number }

/** One reading of a page as the document service sends it. */
export interface Reading { text: string; tables: Array<Array<Array<string | null>>>; words: ReadWord[] }

export const UNREADABLE = '\uFFFD';

const middle = (word: ReadWord) => (word.top + word.bottom) / 2;

export class PlacedText {
  readonly text: string;
  private readonly starts: number[] = [];

  /** The words come in reading order; a new line begins where one stands clearly lower than the last. */
  constructor(readonly words: ReadWord[]) {
    let text = '';
    words.forEach((word, i) => {
      const last = words[i - 1];
      if (last) {
        const sameLine = Math.abs(middle(word) - middle(last)) <= 0.5 * Math.min(word.bottom - word.top, last.bottom - last.top) && word.x0 >= last.x0;
        text += sameLine ? ' ' : '\n';
      }
      this.starts.push(text.length);
      text += word.text;
    });
    this.text = text;
  }

  /** The words that any part of `spans` lies in. */
  wordsIn(spans: Array<[start: number, end: number]>): ReadWord[] {
    return this.words.filter((word, i) => spans.some(([start, end]) => this.starts[i]! < end && this.starts[i]! + word.text.length > start));
  }

  startOf(index: number): number {
    return this.starts[index] ?? this.text.length;
  }
}

const holds = (box: WordPlace, x: number, y: number, slack: number) =>
  x >= box.x0 - slack && x <= box.x1 + slack && y >= box.top - slack && y <= box.bottom + slack;

/** What another reading has in the same places. */
export function atSamePlace(other: ReadWord[], words: ReadWord[]): ReadWord[] {
  return other.filter((there) => words.some((here) =>
    holds(here, (there.x0 + there.x1) / 2, middle(there), 1.5) || holds(there, (here.x0 + here.x1) / 2, middle(here), 0)));
}

export type Rect = [x0: number, top: number, x1: number, bottom: number];

export function rectOf(words: ReadWord[]): Rect | null {
  if (words.length === 0) return null;
  return [
    Math.min(...words.map((w) => w.x0)), Math.min(...words.map((w) => w.top)),
    Math.max(...words.map((w) => w.x1)), Math.max(...words.map((w) => w.bottom)),
  ];
}
