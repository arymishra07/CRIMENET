/** Words, days, text widths and invented names for the papers of held-out-2.ts. Split off without a change to any paper. */
import { indian, type Dice, type Paper, type Truth } from './kit.js';

export const EACH = 5;
export interface Pair { id: string; family: string; invoice: string; source: string; expect: 'SUPPORTED' | 'CONTRADICTED' }

export type Line = Paper['pages'][number][number];
export type Cell = [x: number, text: string];
export type Look = NonNullable<Paper['look']>;
export type Day = [year: number, month: number, day: number];
interface Seller { name: string; address: string; state: string; mail: string; phone: string; trade: string }
interface Buyer { name: string; place: string; state: string; mail: string }
export interface Bill {
  id: string; family: string; seller: Seller; tax?: string; buyer: Buyer; number: string; revision?: string; date: Day; total: number; scope?: Truth['taxScope'];
  /** What was owed before this bill, and what was paid on it and when. */
  old: number; paid: number; paidOn: Day;
  /** The other sums of the bill: an answer with another total must not repeat one of them. */
  sums: number[];
  paper: Paper;
}

// ---- Numbers, words and days -------------------------------------------------------------------------------------

export const nearest = (paise: number) => Math.round(paise / 100) * 100;
export const share = (paise: number, percent: number) => Math.round((paise * percent) / 100);
export const sum = (parts: readonly number[]) => parts.reduce((all, part) => all + part, 0);
export const slash = (paise: number) => (paise % 100 ? indian(paise) : `${indian(paise).slice(0, -3)}/-`);
export const bare = (paise: number) => (paise / 100).toFixed(2);
export const two = (value: number) => String(value).padStart(2, '0');
export const nagari = (text: string) => text.replace(/\d/g, (digit) => '०१२३४५६७८९'[Number(digit)]!);

const UNITS = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen',
  'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];
const HINDI = ('शून्य एक दो तीन चार पाँच छह सात आठ नौ दस ग्यारह बारह तेरह चौदह पंद्रह सोलह सत्रह अठारह उन्नीस बीस इक्कीस बाईस तेईस चौबीस पच्चीस छब्बीस सत्ताईस अट्ठाईस उनतीस '
  + 'तीस इकतीस बत्तीस तैंतीस चौंतीस पैंतीस छत्तीस सैंतीस अड़तीस उनतालीस चालीस इकतालीस बयालीस तैंतालीस चौवालीस पैंतालीस छियालीस सैंतालीस अड़तालीस उनचास पचास इक्यावन बावन तिरपन '
  + 'चौवन पचपन छप्पन सत्तावन अट्ठावन उनसठ साठ इकसठ बासठ तिरसठ चौंसठ पैंसठ छियासठ सड़सठ अड़सठ उनहत्तर सत्तर इकहत्तर बहत्तर तिहत्तर चौहत्तर पचहत्तर छिहत्तर सतहत्तर अठहत्तर उन्यासी '
  + 'अस्सी इक्यासी बयासी तिरासी चौरासी पचासी छियासी सत्तासी अट्ठासी नवासी नब्बे इक्यानवे बानवे तिरानवे चौरानवे पंचानवे छियानवे सत्तानवे अट्ठानवे निन्यानवे').split(' ');

function spell(rupees: number, small: (value: number) => string, names: readonly [string, string, string, string]): string {
  const parts: string[] = [];
  let rest = rupees;
  [10_000_000, 100_000, 1000, 100].forEach((size, i) => {
    const many = Math.floor(rest / size);
    if (many) parts.push(small(many), names[i]!);
    rest %= size;
  });
  if (rest) parts.push(small(rest));
  return parts.join(' ');
}
const english = (value: number) => (value < 20 ? UNITS[value]! : `${TENS[Math.floor(value / 10)]} ${UNITS[value % 10]}`.trim());
export const words = (paise: number) => `${spell(Math.floor(paise / 100), english, ['Crore', 'Lakh', 'Thousand', 'Hundred'])}${paise % 100 ? ` and ${english(paise % 100)} Paise` : ''} Only`;
export const hindiWords = (paise: number) => `${spell(Math.floor(paise / 100), (value) => HINDI[value]!, ['करोड़', 'लाख', 'हजार', 'सौ'])} रुपये${
  paise % 100 ? ` ${HINDI[paise % 100]} पैसे` : ''} मात्र`;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const HINDI_MONTHS = ['जनवरी', 'फरवरी', 'मार्च', 'अप्रैल', 'मई', 'जून', 'जुलाई', 'अगस्त', 'सितम्बर', 'अक्टूबर', 'नवम्बर', 'दिसम्बर'];
export const iso = ([y, m, d]: Day) => `${y}-${two(m)}-${two(d)}`;
export const on = {
  slash: ([y, m, d]: Day) => `${two(d)}/${two(m)}/${y}`,
  dash: ([y, m, d]: Day) => `${two(d)}-${two(m)}-${y}`,
  dot: ([y, m, d]: Day) => `${two(d)}.${two(m)}.${y}`,
  short: ([y, m, d]: Day) => `${d}/${m}/${y % 100}`,
  shortDash: ([y, m, d]: Day) => `${two(d)}-${two(m)}-${y % 100}`,
  book: ([y, m, d]: Day) => `${d}-${MONTHS[m - 1]!.slice(0, 3)}-${y % 100}`,
  bookLong: ([y, m, d]: Day) => `${d}-${MONTHS[m - 1]!.slice(0, 3)}-${y}`,
  spoken: ([y, m, d]: Day) => `${d}${d % 10 === 1 && d !== 11 ? 'st' : d % 10 === 2 && d !== 12 ? 'nd' : d % 10 === 3 && d !== 13 ? 'rd' : 'th'} ${MONTHS[m - 1]} ${y}`,
  hindi: ([y, m, d]: Day) => `${d} ${HINDI_MONTHS[m - 1]} ${y}`,
  mail: ([y, m, d]: Day) => `${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}, ${MONTHS[m - 1]!.slice(0, 3)} ${d}, ${y}`,
};
export const later = ([y, m, d]: Day, days: number): Day => {
  const day = new Date(Date.UTC(y, m - 1, d + days));
  return [day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate()];
};

// ---- Setting text on the page -------------------------------------------------------------------------------------

function wide(text: string, { font = 'Helvetica', size = 11 }: Look): number {
  if (font.startsWith('Courier')) return text.length * 0.6 * size;
  const times = font.startsWith('Times');
  let all = 0;
  for (const letter of text) {
    if (/[\u0941-\u0948\u0900-\u0902\u093c\u094d]/.test(letter)) continue;
    all += /\d/.test(letter) ? (times ? 0.5 : 0.556) : /[,. /|:;']/.test(letter) ? (times ? 0.25 : 0.278) : /[-()]/.test(letter) ? 0.333
      : /[\u0900-\u097f₹=]/.test(letter) ? 0.59 : /[A-Z&%]/.test(letter) ? 0.7 : times ? 0.46 : 0.52;
  }
  return all * size;
}
/** A sum that ends at the given edge, as in a column of figures. */
export const right = (edge: number, text: string, look: Look): Cell => [Math.round((edge - wide(text, look)) * 10) / 10, text];
export const middle = (text: string, look: Look): Cell[] => [[Math.max(40, Math.round((595 - wide(text, look)) / 2)), text]];
export function wrap(text: string, look: Look, room = 490): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ')) {
    if (line && wide(`${line} ${word}`, look) > room) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  return [...lines, line];
}

// ---- Names and numbers of the parties ------------------------------------------------------------------------------

export function some<T>(from: readonly T[], many: number, d: Dice): T[] {
  const left = [...from];
  return Array.from({ length: many }, () => left.splice(d.upTo(left.length), 1)[0]!);
}
export const letters = (many: number, d: Dice) => Array.from({ length: many }, () => d.pick([...'ABCDEFGHJKLMNPQRSTUVWXYZ'])).join('');
export const digits = (many: number, d: Dice) => Array.from({ length: many }, () => d.upTo(10)).join('');
const SIGNS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
/** A tax number of the right shape and with a right check letter. PAN holders of the kind X do not exist, so it is nobody's. */
export function taxNumber(state: string, d: Dice): string {
  const head = `${state}${letters(3, d)}X${letters(1, d)}${digits(4, d)}${letters(1, d)}1Z`;
  return head + checkSign(head);
}
export function checkSign(head: string): string {
  const all = sum([...head].map((sign, i) => { const value = SIGNS.indexOf(sign) * (i % 2 ? 2 : 1); return Math.floor(value / 36) + (value % 36); }));
  return SIGNS[(36 - (all % 36)) % 36]!;
}

export const seller = (name: string, address: string, state: string, mail: string, phone: string, trade: string): Seller => ({ name, address, state, mail, phone, trade });
export const buyer = (name: string, place: string, state: string, mail: string): Buyer => ({ name, place, state, mail });

export const SHOPS = [
  seller('TARNOLIK HARDWARE & PAINTS', '14, Loha Mandi Road, Bhimsari (M.P.)', '23', 'tarnolik.hardware', '90000 00011', 'Cement, Pipes, Paints, Tools & Sanitary Goods'),
  seller('VESHARO PIPE & SANITARY HOUSE', 'Shop 6, Nal Bazar, Kotvindi (M.P.)', '23', 'vesharo.pipes', '90000 00012', 'C.P. Fittings, PVC & GI Pipes, Water Tanks'),
  seller('Ondhera Iron Stores', 'Near Old Octroi Post, Survandi', '09', 'ondhera.iron', '90000 00013', 'Nails, Wire, Hinges and General Hardware'),
  seller('PILVANI BUILDING MATERIAL DEPOT', 'Canal Road, Lakhenvadi (U.P.)', '09', 'pilvani.depot', '90000 00014', 'All Kinds of Building Material'),
  seller('Jhorwal Paints & Electricals', '221, Station Chowk, Bhimsari (M.P.)', '23', 'jhorwal.paints', '90000 00015', 'Paints, Wires, Switches, Hardware'),
];
export const SITES = [
  buyer('Orvanta Builders, Kolar Site', 'Bhimsari', '23', 'orvanta.site'), buyer('Nivkaran Junior School', 'Kotvindi', '23', 'nivkaran.school'),
  buyer('Dholvi Farm House', 'Survandi', '09', 'dholvi.farm'), buyer('Pelvandi Housing Society', 'Lakhenvadi', '09', 'pelvandi.society'),
  buyer('Ujhelvi Guest House', 'Bhimsari', '23', 'ujhelvi.guest'),
];
export const CARRIERS = [
  seller('BELMORA ROADWAYS', 'Plot 7, Transport Nagar, Nagvihar 440099', '27', 'belmora.roadways', '90000 00021', 'Fleet Owners & Transport Contractors'),
  seller('SUVARTEK CARGO MOVERS', 'Godown 3, Ring Road, Survandi 395099', '24', 'suvartek.cargo', '90000 00022', 'Daily Parcel & Full Truck Service'),
  seller('Nirvanto Goods Carriers', '18, Truck Terminal, Hosavari 560099', '29', 'nirvanto.carriers', '90000 00023', 'Full Load Service to All South India'),
  seller('KALVENTO FREIGHT LINES', 'Khasra 52, G.T. Road, Penvihar 122099', '06', 'kalvento.freight', '90000 00024', 'Container, Trailer and Open Body Trucks'),
  seller('ARUNVIK TRANSPORT COMPANY', 'Near Weigh Bridge, Nagvihar 440099', '27', 'arunvik.transport', '90000 00025', 'Regular Service: Nagvihar, Survandi, Bhimsari'),
];
export const SENDERS = [
  buyer('Kestrivan Agro Foods Ltd.', 'Nagvihar', '27', 'kestrivan.accounts'), buyer('Olmira Ceramics Pvt. Ltd.', 'Survandi', '24', 'olmira.accounts'),
  buyer('Tejovan Beverages', 'Hosavari', '29', 'tejovan.accounts'), buyer('Harvinta Steel Tubes Ltd.', 'Penvihar', '06', 'harvinta.accounts'),
  buyer('Dakshora Paper Traders', 'Nagvihar', '27', 'dakshora.accounts'),
];
export const MAKERS = [
  seller('QUENDAR SWITCHGEAR PRIVATE LIMITED', 'Plot C-41, MIDC Phase II, Nagvihar', '27', 'quendar.billing', '90000 00031', 'MAHARASHTRA'),
  seller('ILVORA PACKAGING LLP', 'Survey 88/2, GIDC Estate, Survandi', '24', 'ilvora.billing', '90000 00032', 'GUJARAT'),
  seller('ZESTRAVA CHEMICALS PRIVATE LIMITED', '9, Peenvadi Industrial Area, Hosavari', '29', 'zestrava.billing', '90000 00033', 'KARNATAKA'),
  seller('MORVIKA TEXTILE MILLS LIMITED', 'Mill Road, Sector 5, Penvihar', '06', 'morvika.billing', '90000 00034', 'HARYANA'),
  seller('FENLORA OFFICE SYSTEMS PRIVATE LIMITED', '302, Trade Arcade, Nagvihar', '27', 'fenlora.billing', '90000 00035', 'MAHARASHTRA'),
];
export const TRADERS = [
  buyer('RUDVIK ELECTRICAL AGENCIES', 'MAHARASHTRA', '27', 'rudvik.accounts'), buyer('SANVELI FOODS LLP', 'MAHARASHTRA', '27', 'sanveli.accounts'),
  buyer('OMKARISH PAINTS AND COATINGS', 'KARNATAKA', '29', 'omkarish.accounts'), buyer('LAVRINGI GARMENTS', 'UTTAR PRADESH', '09', 'lavringi.accounts'),
  buyer('DISTRICT LIBRARY SOCIETY NAGVIHAR', 'MAHARASHTRA', '27', 'library.nagvihar'),
];
export const BUILDERS = [
  seller('GRAVELLA CONSTRUCTIONS', '2nd Floor, Lotus Complex, Bhimsari (M.P.)', '23', 'gravella.office', '90000 00041', 'Civil, Road & Building Contractors'),
  seller('Trivanto Buildcon', 'B-12, Shanti Enclave, Penvihar (Haryana)', '06', 'trivanto.office', '90000 00042', 'Engineers and Contractors'),
  seller('HEMSARIK INFRA WORKS', '45, Court Road, Lakhenvadi (U.P.)', '09', 'hemsarik.office', '90000 00043', 'Water Supply, Drainage & Civil Works'),
  seller('Ramkesh Delvani, Labour Contractor', 'Village Dhamnoli, Tehsil Kotvindi (M.P.)', '23', 'delvani.contractor', '90000 00044', 'Masonry, Plaster and Tile Work'),
  seller('OSMIRA INTERIORS & CIVIL WORKS', '17, Palm Street, Hosavari (Karnataka)', '29', 'osmira.office', '90000 00045', 'Turnkey Interior Contractors'),
];
export const OWNERS = [
  buyer('Municipal Girls Hostel Committee', 'Bhimsari', '23', 'hostel.committee'), buyer('Vardhika Auto Parts Ltd.', 'Penvihar', '06', 'vardhika.projects'),
  buyer('Nalvahi Jal Samiti', 'Lakhenvadi', '09', 'nalvahi.samiti'), buyer('Kanthiva Cold Storage', 'Kotvindi', '23', 'kanthiva.store'),
  buyer('Nelvara View Apartments Association', 'Hosavari', '29', 'nelvara.association'),
];
export const WORKS = [['HOSTEL', 'Repair and renovation of hostel block C'], ['SHED', 'Factory shed extension, bay 4 to 7'], ['PIPE', 'Laying of water line and chambers, ward 11'],
  ['COLD', 'Brick work and plaster of cold store compound'], ['LOBBY', 'Renovation of entrance lobby and club room']] as const;
export const HINDI_SHOPS = [
  seller('नवलकेरी टेंट एवं लाइट हाउस', 'पुराना बस स्टैण्ड रोड, कोटवंडी (राज.)', '08', 'navalkeri.tent', '90000 00051', 'शादी, पार्टी एवं समस्त कार्यक्रमों हेतु टेंट, लाइट व सजावट'),
  seller('हरितोषी खाद बीज भण्डार', 'कृषि मण्डी के सामने, लखेनवादी (उ.प्र.)', '09', 'haritoshi.beej', '90000 00052', 'प्रमाणित बीज, खाद एवं कीटनाशक दवा के विक्रेता'),
  seller('मुद्रलेखा प्रिंटिंग प्रेस', 'सुभाष चौक, भीमसरी (म.प्र.)', '23', 'mudralekha.press', '90000 00053', 'बिल बुक, पोस्टर, फ्लेक्स एवं शादी कार्ड'),
  seller('चक्रवेग मोटर वाइंडिंग वर्क्स', 'नहर रोड, कोटविंडी (म.प्र.)', '23', 'chakraveg.motor', '90000 00054', 'सभी प्रकार की मोटर एवं पम्प की मरम्मत'),
  seller('रसवंतिका कैटरर्स', 'गांधी मार्ग, कोटवंडी (राज.)', '08', 'raswantika.caterers', '90000 00055', 'शुद्ध शाकाहारी भोजन, नाश्ता एवं मिष्ठान'),
];
export const HINDI_BUYERS = [
  buyer('वार्षिक उत्सव समिति', 'कोटवंडी', '08', 'utsav.samiti'), buyer('किसान सेवा सहकारी समिति', 'लखेनवादी', '09', 'kisan.samiti'),
  buyer('राजकीय बालिका विद्यालय', 'भीमसरी', '23', 'balika.vidyalaya'), buyer('ग्राम पंचायत धामनोली', 'कोटविंडी', '23', 'dhamnoli.panchayat'),
  buyer('जिला खेल परिषद', 'कोटवंडी', '08', 'khel.parishad'),
];

export const billDay = (d: Dice, first = 3): Day => [2026, d.pick([9, 10, 11]), d.between(first, 20)];
/** A part payment in round figures: between a fifth and two fifths of the bill. */
export const partOf = (total: number, d: Dice) => Math.max(1, Math.round(share(total, d.between(20, 40)) / 50_000)) * 50_000;
/** What was owed before. Never a round 500 as a payment is, or the balance could come out equal to the bill. */
export const before = (low: number, high: number, d: Dice) => { const old = d.between(low, high) * 5000; return old % 50_000 ? old : old + 5000; };
export const known = <T extends object>(truth: T): T => Object.fromEntries(Object.entries(truth).filter(([, value]) => value !== undefined)) as T;
