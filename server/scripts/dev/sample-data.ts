/**
 * Fictional cases for `seed.ts`. Every person, number, account and event is made up.
 * Two clusters and one lone incident, so the map shows more than one colour, and one phone
 * number that appears in two cases.
 */
export interface SampleCase {
  firNumber: string;
  offenseType: string;
  narrative: string;
  latitude: number;
  longitude: number;
  daysAgo: number;
  files?: boolean;
}

const fictional = (text: string) => `Fictional sample. ${text}`;

export const SAMPLE_CASES: SampleCase[] = [
  { firNumber: 'SEED-101', offenseType: 'Armed robbery', daysAgo: 3, latitude: 19.0596, longitude: 72.8295, files: true,
    narrative: fictional('Two riders stopped a jeweller outside the shop and took a bag of ornaments. A witness, Kavita Rao, noted the motorcycle number.') },
  { firNumber: 'SEED-102', offenseType: 'Theft', daysAgo: 5, latitude: 19.0598, longitude: 72.8299, files: true,
    narrative: fictional('A locked shop was opened at night and cash was taken. The shopkeeper, Mahesh Gupta, suspects a former helper.') },
  { firNumber: 'SEED-103', offenseType: 'Theft', daysAgo: 6, latitude: 19.0594, longitude: 72.8292,
    narrative: fictional('A phone was snatched near the station road.') },
  { firNumber: 'SEED-104', offenseType: 'Robbery', daysAgo: 9, latitude: 19.0597, longitude: 72.8297,
    narrative: fictional('A courier was threatened and a parcel was taken.') },
  { firNumber: 'SEED-105', offenseType: 'Theft', daysAgo: 11, latitude: 19.1136, longitude: 72.8697,
    narrative: fictional('A two-wheeler was taken from a parking lot.') },
  { firNumber: 'SEED-106', offenseType: 'Theft', daysAgo: 14, latitude: 19.1138, longitude: 72.8699,
    narrative: fictional('Cable was removed from a building site.') },
  { firNumber: 'SEED-107', offenseType: 'Fraud', daysAgo: 20, latitude: 18.9388, longitude: 72.8354,
    narrative: fictional('A caller posing as a bank officer obtained a one-time code and moved money.') },
];

export const firText = (sample: SampleCase) =>
  `FIRST INFORMATION REPORT (FICTIONAL SAMPLE)\nFIR number: ${sample.firNumber}\nOffence: ${sample.offenseType}\n\n${sample.narrative}\nThe accused named by the complainant is Imran Sheikh, seen with Sunil Bhat.\n`;

const two = (n: number) => String(n).padStart(2, '0');
/** The date and time an Indian record would show, `hours` before the incident. */
function stamp(incident: Date, hours: number): { date: string; time: string } {
  const india = new Date(incident.getTime() - hours * 3_600_000 + 5.5 * 3_600_000);
  return {
    date: `${two(india.getUTCDate())}-${two(india.getUTCMonth() + 1)}-${india.getUTCFullYear()}`,
    time: `${two(india.getUTCHours())}:${two(india.getUTCMinutes())}:00`,
  };
}

const [A, B, C, D] = ['9800000101', '9800000102', '9800000103', '9800000104'];

export function callsCsv(incident: Date): string {
  const calls: [string, string, number, number, string][] = [
    [A!, B!, 30, 120, '1001'], [B!, A!, 6, 45, '1002'], [A!, C!, 2, 30, '1001'],
    [A!, B!, 1.9, 20, '1001'], [A!, B!, 1.8, 15, '1001'], [C!, D!, 1, 200, '1003'], [B!, D!, -2, 80, '1002'],
  ];
  const lines = calls.map(([from, to, hours, seconds, cell]) => {
    const at = stamp(incident, hours);
    return `${from},${to},${at.date},${at.time},${seconds},VOICE,${cell},42`;
  });
  return `A Party,B Party,Call Date,Call Time,Duration,Call Type,First Cell ID,LAC\n${lines.join('\n')}\n`;
}

export const BANK_HOLDER = { accountNumber: '000011112222', ifsc: 'HDFC0000001', bankName: 'HDFC', holderName: 'Imran Sheikh (fictional)' };

export function bankCsv(incident: Date): string {
  const row = (hours: number, narration: string, out: string, inn: string, balance: string, account: string) =>
    `${stamp(incident, hours).date},${narration},${out},${inn},${balance},${account},ICIC0000002,Sample account ${account.slice(-4)}`;
  return [
    'Date,Narration,Withdrawal Amt,Deposit Amt,Closing Balance,Counterparty Account,Counterparty IFSC,Counterparty Name',
    row(96, 'IMPS from a sample account', '', '49000', '49000', '000033334444'),
    row(48, 'IMPS to a sample account', '48000', '', '1000', '000055556666'),
    row(-24, 'NEFT from a sample account', '', '25000', '26000', '000033334444'),
    row(-25, 'UPI to a sample account', '24000', '', '2000', '000077778888'),
  ].join('\n') + '\n';
}

export const TOWERS_CSV = [
  'cellId,lac,lat,lng,address',
  '1001,42,19.0596,72.8295,Sample tower A',
  '1002,42,19.0700,72.8400,Sample tower B',
  '1003,42,19.0500,72.8200,Sample tower C',
].join('\n') + '\n';
