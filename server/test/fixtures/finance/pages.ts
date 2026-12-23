/** Pages as the document service stores them: every word with its box. Cells of a line stand far apart. */
import type { PageWords } from '../../../src/finance/document-reader.js';

export function page(number: number, lines: Array<string | string[]>): PageWords {
  const words = lines.flatMap((line, row) => {
    let x = 50;
    return (typeof line === 'string' ? [line] : line).flatMap((cell) => {
      const placed = cell.split(' ').map((text) => {
        const word = { text, x0: x, top: 60 + row * 20, x1: x + text.length * 6, bottom: 71 + row * 20 };
        x = word.x1 + 3;
        return word;
      });
      x += 60;
      return placed;
    });
  });
  return { page: number, width: 595, height: 842, rotation: 0, words };
}

/** The same with every cell at its own distance from the left edge, as columns and tables stand. A third entry is the size of its letters. */
export function placedPage(number: number, lines: Array<string | Array<[x: number, text: string, size?: number]>>): PageWords {
  const words = lines.flatMap((line, row) => (typeof line === 'string' ? [[50, line] as const] : line).flatMap(([left, cell, size = 10]) => {
    let x = left;
    return cell.split(' ').map((text) => {
      const word = { text, x0: x, top: 60 + row * 20, x1: x + text.length * size * 0.5, bottom: 60 + row * 20 + size };
      x = word.x1 + size * 0.28;
      return word;
    });
  }));
  return { page: number, width: 595, height: 842, rotation: 0, words };
}
