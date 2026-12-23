/** The server takes a list of one megabyte at a time. Hindi letters take three bytes, so there is room to spare. */
const PIECE = 300_000;

/** Cuts a list of towers into pieces, each with the headings, and never inside a quoted address. */
export function piecesOf(csv: string, size = PIECE): string[] {
  const text = csv.replace(/^\uFEFF/, '');
  if (text.length <= size) return [text];
  const lines = text.split('\n');
  const head = lines[0]!;
  const pieces: string[] = [];
  let piece: string[] = [];
  let [length, quotes] = [0, 0];
  for (const line of lines.slice(1)) {
    piece.push(line);
    length += line.length + 1;
    quotes += line.split('"').length - 1;
    if (length >= size && quotes % 2 === 0) {
      pieces.push([head, ...piece].join('\n'));
      piece = [];
      length = 0;
    }
  }
  if (piece.some((line) => line.trim())) pieces.push([head, ...piece].join('\n'));
  return pieces;
}
