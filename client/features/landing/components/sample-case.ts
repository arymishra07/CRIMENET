/** An invented case that shows how lines carry their sources. No real person, number or account. */

export type SampleFile = 'fir' | 'calls' | 'bank';

export const FILES: { id: SampleFile; name: string; kind: string }[] = [
  { id: 'fir', name: 'fir.pdf', kind: 'First information report' },
  { id: 'calls', name: 'calls.csv', kind: 'Call records' },
  { id: 'bank', name: 'statement.csv', kind: 'Bank statement' },
];

export type NodeKind = 'Person' | 'Phone' | 'Account' | 'Vehicle';

export const NODES: { id: string; kind: NodeKind; name: string; x: number; y: number; from: SampleFile }[] = [
  { id: 'ramesh', kind: 'Person', name: 'Ramesh K.', x: 0, y: 110, from: 'fir' },
  { id: 'vehicle', kind: 'Vehicle', name: 'DL01 AB 1234', x: 0, y: 270, from: 'fir' },
  { id: 'phone1', kind: 'Phone', name: '98000 00001', x: 200, y: 20, from: 'fir' },
  { id: 'phone2', kind: 'Phone', name: '98000 00002', x: 420, y: 20, from: 'calls' },
  { id: 'vijay', kind: 'Person', name: 'Vijay S.', x: 420, y: 140, from: 'fir' },
  { id: 'account1', kind: 'Account', name: 'A/c ••3333', x: 200, y: 200, from: 'bank' },
  { id: 'account2', kind: 'Account', name: 'A/c ••4444', x: 420, y: 270, from: 'bank' },
];

export interface SampleLine {
  id: string;
  source: string;
  target: string;
  sourceSide: 'top' | 'right' | 'bottom' | 'left';
  targetSide: 'top' | 'right' | 'bottom' | 'left';
  label: string;
  file: SampleFile;
  where: string;
  text: string;
  inferred?: boolean;
}

export const LINES: SampleLine[] = [
  {
    id: 'uses', source: 'ramesh', target: 'phone1', sourceSide: 'top', targetSide: 'left', label: 'uses',
    file: 'fir', where: 'fir.pdf, page 1', text: '“Ramesh K. used mobile number 98000 00001.”',
  },
  {
    id: 'drove', source: 'ramesh', target: 'vehicle', sourceSide: 'bottom', targetSide: 'top', label: 'rode',
    file: 'fir', where: 'fir.pdf, page 1', text: '“…took the motorcycle DL01 AB 1234 near Sample Market.”',
  },
  {
    id: 'calls', source: 'phone1', target: 'phone2', sourceSide: 'right', targetSide: 'left', label: '3 calls',
    file: 'calls', where: 'calls.csv, rows 2 to 4', text: '1 Dec, 9:15 am, 120 s · 9:40 am, 45 s · 10:05 am, 200 s',
  },
  {
    id: 'holds', source: 'ramesh', target: 'account1', sourceSide: 'right', targetSide: 'left', label: 'holds',
    file: 'bank', where: 'statement.csv, account holder', text: 'The holder named when the officer imported the statement.',
  },
  {
    id: 'paid', source: 'account1', target: 'account2', sourceSide: 'right', targetSide: 'left', label: '₹5,000',
    file: 'bank', where: 'statement.csv, row 2', text: '1 Dec, UPI, ₹5,000 debit.',
  },
  {
    id: 'maybe', source: 'vijay', target: 'phone2', sourceSide: 'top', targetSide: 'bottom', label: 'may use',
    file: 'fir', where: 'Inferred from fir.pdf and calls.csv', inferred: true,
    text: 'The name and the number appear in connected records. An officer has to confirm it.',
  },
];
