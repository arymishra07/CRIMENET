/**
 * Invented papers for a fair test: written without sight of the reader that is tested with them.
 * Five kinds of bill and three kinds of answer from the seller, as Indian businesses print them. Every name, place,
 * address and number is made up: the fourth letter of each PAN is one that is never given out, the vehicles come from
 * an office 00, and all mail addresses end in .example.
 *
 * EACH is the number of bills of each kind. Every bill has an answer of its own, so the three kinds of answer share 25
 * papers (8 or 9 each), and `family` of a pair is the kind of its bill.
 */
import { type Pair, type Line, type Cell, type Look, type Day, type Bill, EACH, nearest, share, sum, slash, bare, two, nagari, words, hindiWords, iso,
  on, later, right, middle, wrap, some, letters, digits, taxNumber, seller, buyer, SHOPS, SITES, CARRIERS, SENDERS, MAKERS, TRADERS, BUILDERS, OWNERS,
  WORKS, HINDI_SHOPS, HINDI_BUYERS, billDay, partOf, before, known } from './held-out-2-parts.js';
import { dice, indian, type Dice, type Paper, type Truth } from './kit.js';

// ---- 1. The cash memo of a hardware shop ----------------------------------------------------------------------------

const GOODS: Array<[name: string, unit: string, low: number, high: number, fewest: number, most: number]> = [
  ['Binding wire 18 gauge', 'kg', 72, 88, 5, 30], ['Cement OPC 53, 50 kg', 'bag', 362, 415, 10, 60], ['PVC pipe 1 inch, 10 ft', 'pc', 118, 165, 6, 30],
  ['Wire nails 2.5 inch', 'kg', 84, 97, 3, 15], ['Exterior paint 20 ltr', 'pail', 2850, 3900, 1, 4], ['Door hinges 4 inch', 'doz', 340, 520, 1, 6],
  ['Bib cock, heavy', 'pc', 285, 440, 4, 16], ['White cement 5 kg', 'pkt', 128, 156, 3, 12], ['Sand paper no. 120', 'doz', 96, 144, 2, 8],
  ['MS angle 35x35x5', 'kg', 62, 74, 20, 90], ['Water tank 500 ltr', 'pc', 2950, 3650, 1, 3],
];

function cashMemo(i: number, d: Dice): Bill {
  const look: Look = { font: 'Courier', size: 10, lineGap: 19 };
  const [id, family, shop, site] = [`hardware-cash-memo-${i + 1}`, 'hardware-cash-memo', SHOPS[i]!, SITES[i]!];
  // Written by hand rupees and paise are parted by = or -, and a round sum ends in /-.
  const sign = ['=', '=', '/', '-', '/'][i]!;
  const money = (paise: number) => (sign === '/' ? indian(paise) : indian(paise).replace('.', sign));
  const round = (paise: number) => (sign === '/' ? slash(paise) : money(paise));
  const tax = i === 2 ? undefined : taxNumber(shop.state, d);
  const date = billDay(d);
  const number = [`${d.between(1010, 4890)}`, `${d.between(201, 989)}`, `A-${d.between(1010, 1990)}`, `${d.between(5010, 8890)}`, `C/${d.between(310, 960)}`][i]!;
  const rows = some(GOODS, d.between(5, 6), d).map(([name, unit, low, high, fewest, most]) => {
    const [many, rate] = [d.between(fewest, most), d.between(low, high) * 100 + d.pick([0, 0, 50])];
    return { name, unit, many, rate, sum: many * rate };
  });
  const goods = sum(rows.map((row) => row.sum));
  const percent = d.between(2, 5);
  const less = i === 1 ? 0 : share(goods, percent);
  const cartage = d.between(3, 12) * 5000;
  const total = nearest(goods - less + cartage);
  const off = total - (goods - less + cartage);
  const [old, paid] = [before(21, 187, d), partOf(total, d)];
  const left = old + total - paid;
  const name = ['Bill Amount', 'NET AMOUNT', 'Total of this memo', 'G. TOTAL', 'Bill Total'][i]!;
  const amount = (label: string, text: string): Line => [[290, label], right(535, text, look)];
  const totalText = round(total);
  const pages: Line[][] = [[
    middle(['|| Shree ||', 'SHUBH LABH', '|| OM ||', 'JAI MATA DI', '|| Shree ||'][i]!, look), middle(shop.name, look), middle(shop.trade, look),
    middle(`${shop.address}   Mob. ${shop.phone}`, look),
    tax ? [[50, `GSTIN ${tax}`], [300, i % 2 ? 'Shop open: 9 to 8, Sunday closed' : 'M.No. 90000 00019 (Shop)']] : 'Not registered under GST',
    ...(tax ? ['Composition taxable person, not eligible to collect tax on supplies'] : []),
    '-'.repeat(81), middle(i % 2 ? 'CASH / CREDIT MEMO' : 'CASH MEMO', look),
    [[50, `No. ${number}`], [400, i === 3 ? `Dt. ...../${two(date[1])}/26` : `Dt. ${on.short(date)}`]],
    `M/s ${site.name}, ${site.place}`, '-'.repeat(81),
    [[50, 'SN'], [80, 'PARTICULARS'], [270, 'QTY'], [380, 'RATE'], [493, 'AMOUNT']], '-'.repeat(81),
    ...rows.map((row, k): Line => [[50, `${k + 1}`], [80, row.name], [270, `${row.many} ${row.unit}`], right(410, money(row.rate), look), right(535, money(row.sum), look)]),
    '-'.repeat(81), amount('Total', money(goods)),
    ...(less ? [amount(`Less Disc. ${percent}%`, money(less))] : []), amount(i % 2 ? 'Cartage' : 'Auto / Hamali', money(cartage)),
    ...(off ? [amount('R/off', `${off < 0 ? '(-)' : '(+)'} ${money(Math.abs(off))}`)] : []),
    amount(name, i % 2 ? `Rs. ${totalText}` : totalText),
    ...wrap(`Rupees ${words(total)}`, look),
    ...(i % 2 ? [[[50, 'Old Balance'], [220, 'Cash Received'], [400, 'Balance Due']], [[50, round(old)], [220, round(paid)], [400, round(left)]]] as Line[]
      : [`Old Bal. ${round(old)}  +  This Memo  -  Cash Recd. ${round(paid)}  =  Bal. ${round(left)}`]),
    [[50, 'E. & O. E.'], [300, `For ${shop.name}`]], [[50, 'Goods once sold will not be taken back.'], [380, 'Signature']],
  ]];
  const truth = known<Truth>({ kind: 'INVOICE', issuer: shop.name, issuerTaxId: tax, invoiceId: number, invoiceDate: i === 3 ? undefined : iso(date), total: `${total}`, currency: 'INR' });
  return { id, family, seller: shop, tax, buyer: site, number, date, total, old, paid, paidOn: date, sums: [goods, less, cartage, old, paid, left],
    paper: { id, family, pages, look, truth, totalText } };
}

// ---- 2. The freight bill of a transporter -------------------------------------------------------------------------

const TOWNS = ['Survandi', 'Bhimsari', 'Hosavari', 'Penvihar', 'Kotvindi', 'Lakhenvadi', 'Nagvihar'];

function freightBill(i: number, d: Dice): Bill {
  const look: Look = { font: 'Helvetica', size: 8.5, lineGap: 19, left: 40 };
  const [id, family, carrier, sender] = [`freight-bill-${i + 1}`, 'freight-bill', CARRIERS[i]!, SENDERS[i]!];
  const [tax, theirs] = [taxNumber(carrier.state, d), taxNumber(sender.state, d)];
  const date = billDay(d, 10);
  const serial = d.between(112, 988);
  const number = [`BR/FB/26-27/${serial}`, `${serial}`, `NGC-${serial}/26`, `KFL/PNV/${two(d.between(1, 9))}/${serial}`, `ATC ${serial}`][i]!;
  const from = sender.place;
  const first = d.between(20110, 88800);
  const plate = ({ 27: 'MH', 24: 'GJ', 29: 'KA', '06': 'HR' } as Record<string, string>)[carrier.state]!;
  const days = Array.from({ length: d.between(3, 5) }, () => d.between(1, date[2] - 1)).sort((a, b) => a - b);
  const rows = days.map((day, k) => {
    const [kilos, rate] = [d.between(420, 2480) * 10, d.between(870, 1890) * 100];
    const [freight, hamali, wait] = [Math.round((kilos * rate) / 1000), d.between(6, 30) * 5000, d.pick([0, 0, 1, 2]) * 80_000];
    return { lr: first + k * 7 + d.between(0, 6), day: [date[0], date[1], day] as Day, truck: `${plate} 00 ${letters(2, d)} 00${digits(2, d)}`, to: d.pick(TOWNS.filter((town) => town !== from)),
      kilos, freight, hamali, wait, sum: freight + hamali + wait };
  });
  const [freight, hamali, wait, gross] = [sum(rows.map((row) => row.freight)), sum(rows.map((row) => row.hamali)), sum(rows.map((row) => row.wait)), sum(rows.map((row) => row.sum))];
  const less = i % 2 ? 0 : d.between(9, 60) * 5000;
  const total = nearest(gross - less);
  const off = total - (gross - less);
  const paid = partOf(total, d);
  const scope = i === 4 ? undefined : 'EXCLUSIVE' as const;
  const edges = [385, 432, 484, 555];
  const figures = (values: number[]) => values.map((value, k) => right(edges[k]!, value || k !== 2 ? indian(value) : '-', look));
  const totalText = i === 2 ? slash(total) : indian(total);
  const line = (label: string, text: string): Line => [[300, label], right(555, text, look)];
  const head: Line[] = i % 2
    ? [[[40, 'Bill No.'], [180, 'Bill Date'], [300, 'Party'], [470, 'Due Date']], [[40, number], [180, on.slash(date)], [300, sender.name], [470, on.slash(later(date, 15))]],
      [[40, `Party GSTIN: ${theirs}`], [300, `Loading point: ${from}`]]]
    : [[[40, `To, M/s ${sender.name}`], [370, 'Bill No.'], [430, `: ${number}`]], [[40, `${from}   GSTIN: ${theirs}`], [370, 'Bill Date'], [430, `: ${on.dash(date)}`]],
      [[40, `Period: ${on.shortDash([date[0], date[1], 1])} to ${on.shortDash(later(date, -1))}`], [370, 'SAC'], [430, ': 996511']]];
  const reverse = ['GST on this freight is to be paid by you under reverse charge (RCM). GST is not included in this bill.',
    'Tax payable under reverse charge: YES. The amount of this bill is without GST.', 'GST @ 5% extra, payable by the consignor directly to Government under RCM; not charged in this bill.',
    'We have not charged GST. The person who pays the freight has to deposit GST under RCM, over and above this bill.'][i];
  const pages: Line[][] = [[
    [[40, `Subject to ${carrier.address.split(',').at(-1)!.trim().split(' ')[0]} Jurisdiction only`], [430, `Ph. ${carrier.phone}`]],
    middle(carrier.name, look), middle(carrier.trade, look), middle(carrier.address, look),
    [[40, `GSTIN: ${tax}`], [300, `PAN: ${tax.slice(2, 12)}`]], middle(['FREIGHT BILL', 'TRANSPORT BILL', 'FREIGHT BILL', 'BILL OF FREIGHT CHARGES', 'FREIGHT BILL'][i]!, look), ...head, '',
    [[40, 'L.R. No.'], [82, 'L.R. Date'], [126, 'Vehicle No.'], [195, 'Destination'], right(320, 'Wt. (MT)', look), right(385, 'Freight', look), right(432, 'Hamali', look), right(484, 'Detention', look), right(555, 'Amount', look)],
    ...rows.map((row): Line => [[40, `${row.lr}`], [82, on.shortDash(row.day)], [126, row.truck], [195, row.to], right(320, (row.kilos / 1000).toFixed(3), look),
      ...figures([row.freight, row.hamali, row.wait, row.sum])]),
    [[195, 'Total'], right(320, (sum(rows.map((row) => row.kilos)) / 1000).toFixed(3), look), ...figures([freight, hamali, wait, gross])], '',
    ...(less ? [line(i ? 'Less: Shortage claim' : 'Less: Discount allowed', `(-) ${indian(less)}`)] : []),
    ...(off ? [line('Rounding off', `${off < 0 ? '(-)' : '(+)'} ${indian(Math.abs(off))}`)] : []),
    line(['TOTAL BILL AMOUNT', 'Total Freight Bill Rs.', 'BILL AMOUNT', 'Grand Total', 'TOTAL BILL VALUE'][i]!, i % 2 ? totalText : `Rs. ${totalText}`),
    line(i % 2 ? 'Less: Advance received' : 'Less: Advance paid to driver', indian(paid)), line(i % 2 ? 'Balance freight to pay' : 'BALANCE PAYABLE', indian(total - paid)),
    ...wrap(`Bill amount in words: Rupees ${words(total)}`, look, 510), ...(reverse ? [reverse] : []),
    'Interest at 18% per year will be charged if the bill is not paid within 15 days.', `Bank: A/c 0000000000${two(i + 1)}, IFSC XXXX0000000`,
    [[40, 'Enclosed: L.R. copies with receipt'], [380, `for ${carrier.name}`]], '', [[380, 'Authorised Signatory']],
  ]];
  const truth = known<Truth>({ kind: 'INVOICE', issuer: carrier.name, issuerTaxId: tax, invoiceId: number, invoiceDate: iso(date), total: `${total}`, currency: 'INR', taxScope: scope });
  return { id, family, seller: carrier, tax, buyer: sender, number, date, total, scope, old: before(41, 377, d), paid, paidOn: date, sums: [freight, hamali, wait, gross, less, paid, total - paid],
    paper: { id, family, pages, look, truth, totalText } };
}

// ---- 3. The print of a government e-invoice --------------------------------------------------------------------------

const PRODUCTS: Array<Array<[name: string, hsn: string, unit: string, low: number, high: number, fewest: number, most: number, rate: number]>> = [
  [['MCB 32A 2 POLE', '853620', 'NOS', 380, 560, 20, 160, 18], ['DISTRIBUTION BOX', '853710', 'NOS', 1450, 2600, 4, 30, 18], ['CONTACTOR 25A', '853649', 'NOS', 890, 1370, 6, 40, 18]],
  [['CORRUGATED BOX', '481910', 'NOS', 14, 31, 900, 4800, 5], ['PRINTED POUCH', '392321', 'KGS', 190, 265, 40, 310, 18], ['BOPP TAPE 48MM', '391910', 'ROL', 38, 62, 100, 720, 18]],
  [['TITANIUM DIOXIDE', '320611', 'KGS', 205, 288, 50, 400, 18], ['ACRYLIC EMULSION', '390690', 'KGS', 96, 142, 100, 900, 18], ['MINERAL SPIRIT', '271012', 'LTR', 84, 118, 100, 600, 18]],
  [['COTTON FABRIC 58"', '520811', 'MTR', 112, 178, 200, 1600, 5], ['DYED YARN 40S', '520523', 'KGS', 288, 372, 40, 260, 5], ['LINING CLOTH', '540752', 'MTR', 41, 66, 200, 900, 5]],
  [['READING TABLE', '940330', 'NOS', 5200, 8400, 2, 14, 18], ['STEEL BOOK RACK', '940320', 'NOS', 6100, 9300, 2, 16, 18], ['VISITOR CHAIR', '940179', 'NOS', 1650, 2900, 6, 40, 18]],
];

function eInvoice(i: number, d: Dice): Bill {
  const look: Look = { font: 'Helvetica', size: 7.5, lineGap: 17, left: 30 };
  const [id, family, maker, trader] = [`e-invoice-print-${i + 1}`, 'e-invoice-print', MAKERS[i]!, TRADERS[i]!];
  const [tax, theirs] = [taxNumber(maker.state, d), taxNumber(trader.state, d)];
  const [date, serial] = [billDay(d), d.between(108, 976)];
  const number = [`QSPL/26-27/0${serial}`, `IL2627${serial}`, `ZC-${serial}-26`, `MTM/${two(date[1])}/${serial}`, `FOS/NGV/${serial}`][i]!;
  const money = i % 2 ? indian : bare;
  const inside = maker.state === trader.state;
  const rows = PRODUCTS[i]!.slice(0, i === 3 ? 3 : d.between(2, 3)).map(([name, hsn, unit, low, high, fewest, most, rate]) => {
    const [many, price] = [d.between(fewest, most), d.between(low, high) * 100 + d.pick([0, 25, 50])];
    const less = share(many * price, d.pick([0, 0, 2, 5]));
    const value = many * price - less;
    const half = share(value, rate / 2);
    const levy = inside ? [half, half, 0] : [0, 0, share(value, rate)];
    return { name, hsn, unit, many, price, less, value, rate, levy, sum: value + sum(levy) };
  });
  const value = sum(rows.map((row) => row.value));
  const levy = [0, 1, 2].map((k) => sum(rows.map((row) => row.levy[k]!)));
  const less = i === 2 ? d.between(4, 22) * 2500 : 0;
  const other = i % 2 ? d.between(6, 40) * 2500 : 0;
  const plain = value + sum(levy) - less + other;
  // Two of the five are not rounded: their total has paise.
  const total = i === 1 || i === 4 ? plain : nearest(plain);
  const stamp = later(date, d.between(0, 1));
  const clock = `${two(d.between(10, 18))}:${two(d.upTo(60))}:${two(d.upTo(60))}`;
  const columns = [30, 85, 137, 189, 241, 293, 345, 392, 445, 499];
  const totalText = money(total);
  const pages: Line[][] = [[
    [[30, i % 2 ? 'e-Invoice (Duplicate for Recipient)' : 'e-Invoice'], [470, 'Page 1 of 1']],
    '1.e-Invoice Details', `IRN : ${Array.from({ length: 64 }, () => d.pick([...'0123456789abcdef'])).join('')}`,
    [[30, `Ack. No. : 1${digits(14, d)}`], [300, `Ack. Date : ${on.dash(stamp)} ${clock}`]],
    '2.Transaction Details',
    [[30, 'Supply type Code : B2B'], [210, `Document No : ${number}`], [400, `IGST on Intra-State supply : No`]],
    [[30, `Place of Supply : ${trader.place}`], [210, 'Document Type : Tax Invoice'], [400, `Document Date : ${on.dash(date)}`]],
    '3.Party Details', [[30, 'Supplier'], [310, 'Recipient']], [[30, `GSTIN : ${tax}`], [310, `GSTIN : ${theirs}`]], [[30, maker.name], [310, trader.name]],
    [[30, maker.address], [310, `Main Market Road`]], [[30, `Phone : ${maker.phone}  ${maker.trade}`], [310, `Phone : 90000 0009${i}  ${trader.place}`]],
    '4.Details of Goods / Services',
    [[30, 'S.No'], [52, 'Item'], [142, 'HSN'], [180, 'Quantity'], [217, 'Unit'], [252, 'Unit Price'], [303, 'Discount'], [354, 'Taxable'], [406, 'Tax Rate (GST +'], [470, 'Other'], [530, 'Total']],
    [[52, 'Description'], [142, 'Code'], [260, '(Rs)'], [310, '(Rs)'], [348, 'Amount (Rs)'], [406, 'Cess | St.Cess)'], [463, 'Charges(Rs)'], [530, '(Rs)']],
    ...rows.map((row, k): Line => [[30, `${k + 1}`], [52, row.name], [142, row.hsn], right(211, `${row.many}`, look), [217, row.unit], right(290, money(row.price), look), right(336, money(row.less), look),
      right(394, money(row.value), look), [406, `${row.rate} + 0 | 0 + 0`], right(505, '0', look), right(565, money(row.sum), look)]),
    '',
    ["Tax'ble Amt", 'CGST Amt', 'SGST Amt', 'IGST Amt', 'CESS Amt', 'State CESS', 'Discount', 'Other Chrgs', 'Round Off', 'Tot Inv. Amt'].map((label, k): Cell => [columns[k]!, label]),
    [value, ...levy, 0, 0, less, other, total - plain, total].map((part, k): Cell => [columns[k]!, part < 0 ? `-${money(-part)}` : money(part)]),
    '', [[30, `Generated By : ${tax}`], [300, `Print Date : ${on.dash(later(stamp, d.between(0, 3)))} ${clock}`]],
    [[30, 'eSign'], [300, `Digitally Signed by the Invoice Portal on : ${on.dash(stamp)} ${clock}`]],
  ]];
  const truth: Truth = { kind: 'INVOICE', issuer: maker.name, issuerTaxId: tax, invoiceId: number, invoiceDate: iso(date), total: `${total}`, currency: 'INR', taxScope: 'INCLUSIVE' };
  return { id, family, seller: maker, tax, buyer: trader, number, date, total, scope: 'INCLUSIVE', old: before(103, 890, d), paid: partOf(total, d), paidOn: later(date, d.between(2, 7)),
    sums: [value, ...levy, less, other, plain, ...rows.flatMap((row) => [row.value, row.sum])], paper: { id, family, pages, look, truth, totalText } };
}

// ---- 4. The running bill of a contractor, with the total on its second page ----------------------------------------------

const JOBS: Array<[name: string, unit: string, low: number, high: number, fewest: number, most: number]> = [
  ['Excavation in ordinary soil, with disposal', 'cum', 210, 340, 60, 320], ['P.C.C. 1:4:8 in foundation', 'cum', 4650, 5600, 8, 46], ['R.C.C. M-20 in slab and beam', 'cum', 7100, 8600, 10, 58],
  ['Brick work in cement mortar 1:6', 'cum', 5400, 6500, 14, 90], ['Plaster 12 mm, 1:4, both faces', 'sqm', 215, 310, 180, 980], ['Vitrified tile flooring 600 x 600', 'sqm', 980, 1420, 60, 420],
  ['Two coats of exterior paint', 'sqm', 118, 176, 200, 1100], ['Steel reinforcement Fe-500D', 'kg', 74, 93, 600, 4200],
];

function runningBill(i: number, d: Dice): Bill {
  const look: Look = { font: 'Times-Roman', size: 10.5, lineGap: 22 };
  const [id, family, builder, owner] = [`running-account-bill-${i + 1}`, 'running-account-bill', BUILDERS[i]!, OWNERS[i]!];
  const own = i === 3 ? undefined : taxNumber(builder.state, d);
  const theirs = taxNumber(owner.state, d);
  const [date, turn] = [billDay(d), d.between(3, 6)];
  const [code, work] = WORKS[i]!;
  const number = [`GC/${code}/RA-0${turn}`, `TB-${code}-R.A.${turn}`, `HIW/26-27/${d.between(21, 94)}`, `${code}/0${turn}`, `OIC/${code}/RA${turn}/26`][i]!;
  const revision = i === 0 ? '1' : i === 2 ? '2' : i === 4 ? '0' : undefined;
  const rows = some(JOBS, d.between(5, 6), d).map(([name, unit, low, high, fewest, most]) => {
    const [many, rate] = [d.between(fewest * 100, most * 100), d.between(low, high) * 100];
    return { name, unit, many, rate, sum: Math.round((many * rate) / 100) };
  });
  const done = sum(rows.map((row) => row.sum));
  const earlier = nearest(share(done, d.between(48, 71)));
  const now = done - earlier;
  const half = own ? share(now, 9) : 0;
  const total = nearest(now + 2 * half);
  const off = total - (now + 2 * half);
  const [keep, tds, advance] = [nearest(share(now, 5)), nearest(share(now, i === 3 ? 1 : 2)), partOf(total, d) / 2];
  const net = total - keep - tds - advance;
  const totalText = i % 2 ? slash(total) : indian(total);
  const marks = [...'ABCDEFGHJKLMN'];
  const steps: Array<[label: string, text: string]> = [
    ['Value of work done up to date (brought from page 1)', indian(done)], [`Less: value of work in earlier bills (R.A. 1 to ${turn - 1})`, indian(earlier)], ['Value of work done in this bill', indian(now)],
    ...(own ? [['Add: CGST @ 9% on the above', indian(half)], ['Add: SGST @ 9% on the above', indian(half)]] as Array<[string, string]> : []),
    ...(off ? [['Rounding', `${off < 0 ? '(-)' : ''}${indian(Math.abs(off))}`]] as Array<[string, string]> : []),
    [['TOTAL AMOUNT OF THIS BILL', 'Gross amount of this R.A. bill, with GST', 'TOTAL OF THIS BILL (WITH GST)', 'Total amount of this bill', 'TOTAL BILL VALUE (work + GST)'][i]!, `Rs. ${totalText}`],
    ['Less: retention money 5% of work in this bill', indian(keep)], [`Less: T.D.S. ${i === 3 ? 1 : 2}% u/s 194C`, indian(tds)], ['Less: recovery of mobilisation advance', indian(advance)],
    [i % 2 ? 'Cheque to be released now' : 'NET AMOUNT PAYABLE NOW', indian(net)],
  ];
  const pages: Line[][] = [[
    middle(builder.name, look), middle(builder.trade, look), middle(`${builder.address}   Mob. ${builder.phone}`, look),
    own ? `GSTIN: ${own}` : 'GSTIN: applied for. No GST is charged in this bill.', middle('RUNNING ACCOUNT BILL', look),
    [[50, `R.A. Bill No.: ${number}`], [270, revision ? `Rev. ${revision}` : `Sheet: Abstract + M.B.`], [400, `Date: ${on.dot(date)}`]],
    `Name of work: ${work}`, [[50, `Agreement No. ${d.between(11, 97)}/2026-27 dated ${on.dot([2026, d.between(4, 7), d.between(1, 28)])}`], [330, `M.B. No. ${d.between(100, 480)}, page ${d.between(12, 80)}`]],
    [[50, `Client: ${owner.name}, ${owner.place}`], [370, `GSTIN: ${theirs}`]], '',
    [[50, 'Item'], [80, 'Description of work'], [300, 'Unit'], right(385, 'Qty. to date', look), right(450, 'Rate', look), right(545, 'Amount to date', look)],
    ...rows.map((row, k): Line => [[50, `${k + 1}.`], [80, row.name], [300, row.unit], right(385, (row.many / 100).toFixed(2), look), right(450, indian(row.rate), look), right(545, indian(row.sum), look)]),
    '', [[80, 'Total carried to page 2'], right(545, indian(done), look)], '', [[50, 'Measured by: Site Engineer'], [450, 'Page 1 of 2']],
  ], [
    [[50, builder.name], [370, `Bill No. ${number}`]], middle('ABSTRACT OF BILL', look), '',
    ...steps.flatMap(([label, text], k): Line[] => [[[50, `${marks[k]}.`], [75, label], right(545, text, look)],
      ...(text === `Rs. ${totalText}` ? wrap(`(Rupees ${words(total)})`, look, 460).map((part): Line => [[75, part]]) : [])]),
    '', 'Certified that the work has been done as per the agreement and entered in the measurement book.', '',
    [[50, 'Checked by'], [380, `For ${builder.name}`]], '', [[50, 'Engineer in charge'], [380, 'Contractor'], [480, 'Page 2 of 2']],
  ]];
  const scope = own ? 'INCLUSIVE' as const : undefined;
  const truth = known<Truth>({ kind: 'INVOICE', issuer: builder.name, issuerTaxId: own, invoiceId: number, revision, invoiceDate: iso(date), total: `${total}`, currency: 'INR', taxScope: scope });
  return { id, family, seller: builder, tax: own, buyer: owner, number, revision, date, total, scope, old: before(410, 1900, d), paid: partOf(total, d), paidOn: later(date, d.between(3, 8)),
    sums: [done, earlier, now, half, keep, tds, advance, net], paper: { id, family, pages, look, truth, totalText } };
}

// ---- 5. The bill of a shop in Hindi, some with English beside it ---------------------------------------------------------

const HINDI_GOODS: Array<Array<[name: string, low: number, high: number, fewest: number, most: number]>> = [
  [['शामियाना 18 x 36', 1750, 2600, 2, 8], ['कुर्सी (कवर सहित)', 14, 24, 100, 450], ['गद्दा चादर सेट', 45, 70, 20, 90], ['जनरेटर (प्रतिदिन)', 3200, 4800, 1, 3], ['स्टेज सजावट', 6500, 11500, 1, 1], ['लाइट स्टैण्ड', 160, 240, 10, 40]],
  [['गेहूँ बीज (40 कि.ग्रा.)', 1380, 1720, 4, 22], ['सरसों बीज (1 कि.ग्रा.)', 680, 910, 3, 18], ['जिंक (10 कि.ग्रा.)', 540, 720, 3, 14], ['कीटनाशक दवा (1 लीटर)', 620, 980, 2, 12], ['स्प्रे पम्प 16 लीटर', 1650, 2400, 1, 4]],
  [['बिल बुक 50 x 3', 130, 190, 20, 90], ['पोस्टर बहुरंगी', 11, 19, 200, 1200], ['फ्लेक्स बैनर (वर्ग फुट)', 14, 22, 120, 700], ['परिचय पत्र', 38, 60, 60, 380], ['लेटर पैड (100 पेज)', 95, 140, 20, 80]],
  [['मोटर वाइंडिंग 5 एच.पी.', 3400, 4900, 1, 3], ['बेयरिंग 6205', 210, 340, 2, 10], ['पम्प सील', 260, 420, 1, 6], ['केबल 4 एम.एम. (मीटर)', 68, 96, 30, 150], ['स्टार्टर मरम्मत', 850, 1500, 1, 3], ['मजदूरी एवं भाडा', 900, 1800, 1, 2]],
  [['भोजन थाली', 180, 290, 80, 260], ['नाश्ता पैकेट', 45, 80, 80, 300], ['लड्डू (कि.ग्रा.)', 380, 520, 5, 30], ['चाय काउंटर', 2200, 3600, 1, 2], ['वेटर सेवा', 550, 750, 4, 14]],
];

function hindiBill(i: number, d: Dice): Bill {
  const look: Look = { font: 'Helvetica', size: 10.5, lineGap: 22 };
  const [id, family, shop, party] = [`hindi-shop-bill-${i + 1}`, 'hindi-shop-bill', HINDI_SHOPS[i]!, HINDI_BUYERS[i]!];
  // The fourth is filled in with the figures of the Hindi script; the printed serial number and the tax number are not.
  const own = i === 3 ? nagari : (text: string) => text;
  const both = i === 2 || i === 4;
  const say = (hindi: string, latin: string) => (both ? `${hindi} / ${latin}` : hindi);
  const [tax, date, number] = [taxNumber(shop.state, d), billDay(d), `${d.between(114, 978)}`];
  const rows = some(HINDI_GOODS[i]!, d.between(4, HINDI_GOODS[i]!.length), d).map(([name, low, high, fewest, most]) => {
    const [many, rate] = [d.between(fewest, most), d.between(low, high) * 100 + d.pick([0, 0, 50])];
    return { name, many, rate, sum: many * rate };
  });
  const goods = sum(rows.map((row) => row.sum));
  const less = d.between(3, 16) * 2500 + (i === 1 ? 50 : 0);
  // The seed shop sells at prices that already hold the tax, so it adds none.
  const percent = i === 1 ? 0 : i === 4 ? 2.5 : 9;
  const half = share(goods - less, percent);
  const total = nearest(goods - less + 2 * half);
  const off = total - (goods - less + 2 * half);
  const [old, paid] = [before(21, 160, d), partOf(total, d)];
  const left = total + old - paid;
  const totalText = own(i === 1 ? slash(total) : indian(total));
  const line = (label: string, text: string): Line => [[270, label], right(540, text, look)];
  const pages: Line[][] = [[
    middle(['॥ श्री गणेशाय नमः ॥', '॥ जय किसान ॥', '॥ श्री ॥', '॥ श्री विश्वकर्मणे नमः ॥', '॥ श्री गणेशाय नमः ॥'][i]!, look), middle(shop.name, look), middle(shop.trade, look),
    middle(`${shop.address}   मो. ${shop.phone}`, look), [[50, `${both ? 'GSTIN' : 'जी.एस.टी. नं.'} ${tax}`], [400, both ? 'बिल / TAX INVOICE' : 'बिल']],
    [[50, `${say('बिल क्रमांक', 'Bill No.')} ${number}`], [350, `${say('दिनांक', 'Date')} ${own(i === 1 ? on.hindi(date) : i === 2 ? on.dot(date) : on.slash(date))}`]],
    [[50, `${say('नाम', 'Name')} : ${party.name}, ${party.place}`]],
    ...(i === 0 || i === 4 ? [`कार्यक्रम दिनांक : ${on.slash(later(date, -3))} से ${on.slash(later(date, -2))}`] : []), '',
    [[50, 'क्र.'], [80, say('विवरण', 'Particulars')], right(300, say('संख्या', 'Qty'), look), right(410, say('दर', 'Rate'), look), right(540, say('राशि', 'Amount'), look)],
    ...rows.map((row, k): Line => [[50, own(`${k + 1}`)], [80, own(row.name)], right(300, own(`${row.many}`), look), right(410, own(indian(row.rate)), look), right(540, own(indian(row.sum)), look)]),
    '', line(say('योग', 'Total'), own(indian(goods))), line(say('छूट', 'Discount'), own(`(-) ${indian(less)}`)),
    ...(percent ? [line(say('कर योग्य राशि', 'Taxable'), own(indian(goods - less))), [[50, own(`सी.जी.एस.टी. ${percent}%  ${indian(half)}`)], [270, own(`एस.जी.एस.टी. ${percent}%`)], right(540, own(indian(half)), look)] as Line] : []),
    ...(off ? [line(say('पूर्णांक', 'Round off'), own(`${off < 0 ? '(-)' : '(+)'} ${indian(Math.abs(off))}`))] : []),
    line(['बिल की कुल राशि', 'कुल बिल राशि', 'कुल राशि / Bill Total', 'इस बिल का कुल योग', 'कुल राशि / Grand Total'][i]!, `${i % 2 ? 'रु.' : '₹'} ${totalText}`),
    ...wrap(`अक्षरी : ${hindiWords(total)}`, look), ...(i === 1 ? ['सभी दरें जी.एस.टी. सहित हैं। कुल राशि में जी.एस.टी. सम्मिलित है।'] : []),
    [[50, say('पिछला बकाया', 'Old')], [210, say('जमा', 'Advance')], [370, say('शेष देय', 'Balance')]], [[50, own(indian(old))], [210, own(indian(paid))], [370, own(indian(left))]],
    [[50, 'भूल चूक लेनी देनी'], [330, `वास्ते ${shop.name}`]],
  ]];
  const truth: Truth = { kind: 'INVOICE', issuer: shop.name, issuerTaxId: tax, invoiceId: number, invoiceDate: iso(date), total: `${total}`, currency: 'INR', taxScope: 'INCLUSIVE' };
  return { id, family, seller: shop, tax, buyer: party, number, date, total, scope: 'INCLUSIVE', old, paid, paidOn: date, sums: [goods, less, goods - less, half, old, paid, left],
    paper: { id, family, pages, look, truth, totalText } };
}

// ---- The answers of the sellers ----------------------------------------------------------------------------------

type Answer = (bill: Bill, total: number, n: number, d: Dice) => Paper;
const named = (bill: Bill) => `${bill.number}${bill.revision ? ` (Rev. ${bill.revision})` : ''}`;
const answered = (bill: Bill, family: string, pages: Line[][], look: Look, total: number, totalText: string, told: { tax: boolean; date: boolean; scope: boolean }): Paper => ({
  id: `${bill.id}-${family}`, family, pages, look, totalText,
  truth: known<Truth>({ kind: 'SUPPLIER_CONFIRMATION', issuer: bill.seller.name, issuerTaxId: told.tax ? bill.tax : undefined, invoiceId: bill.number, revision: bill.revision,
    invoiceDate: told.date ? iso(bill.date) : undefined, total: `${total}`, currency: 'INR', taxScope: told.scope ? bill.scope : undefined }),
});

// ---- 6. A printed e-mail, with the question (and its amount) quoted below the answer ----------------------------------------

const PEOPLE = ['Accounts Department', 'S. Melvani, Accountant', 'P. Thoravat (Billing)', 'Office Manager', 'K. Ilandri, Accounts', 'Accounts Desk', 'R. Suvane, Cashier', 'Billing Section', 'M. Dharvesh'];

const mail: Answer = (bill, total, n, d) => {
  const look: Look = { font: 'Helvetica', size: 10, lineGap: 20 };
  const [asked, sent]: [Day, Day] = [[2026, 12, d.between(3, 9)], [2026, 12, d.between(10, 18)]];
  const told = { tax: n % 2 === 0, date: n !== 4, scope: n !== 3 && n !== 7 };
  const [us, them] = [`${bill.seller.mail}@post.example`, `${bill.buyer.mail}@office.example`];
  const day = n % 3 === 1 ? on.slash(bill.date) : on.spoken(bill.date);
  const totalText = n % 4 === 2 ? slash(total) : indian(total);
  const tax = !told.scope || !bill.scope ? '' : bill.scope === 'INCLUSIVE' ? ['This amount includes GST.', 'The bill value given here is inclusive of CGST/SGST or IGST as charged.', 'Amount is with GST.'][n % 3]!
    : ['This is without GST, which you have to pay under reverse charge.', 'The bill value given here does not include GST (reverse charge applies).', 'Amount is excluding GST.'][n % 3]!;
  const rest = total - bill.paid;
  const body: Line[] = n % 3 === 0 ? [
    ...wrap(`We refer to your mail below. Our bill no. ${named(bill)}${told.date ? ` dated ${day}` : ''} was issued by us to ${bill.buyer.name}. As per our books the total of this bill is Rs. ${totalText} (Rupees ${
      words(total)}). ${tax}`.trim(), look),
    ...wrap(`Out of this we have received Rs. ${indian(bill.paid)} on ${on.dash(bill.paidOn)} and Rs. ${indian(rest)} is still to come.`, look),
  ] : n % 3 === 1 ? [
    'Please find below the details as per our office copy.', '',
    [[50, 'Our Bill No.'], ...(told.date ? [[215, 'Bill Date']] as Cell[] : []), [300, 'Bill Value (Rs.)'], [395, 'Received (Rs.)'], [485, 'Pending (Rs.)']],
    [[50, named(bill)], ...(told.date ? [[215, day]] as Cell[] : []), [300, totalText], [395, indian(bill.paid)], [485, indian(rest)]], '', ...(tax ? [tax] : []),
  ] : [
    'Reply to your points:', `1) Bill ${named(bill)} is ours${told.date ? `, date of bill ${day}` : ''}.`, `2) Final amount of the bill is Rs. ${totalText}`, ...(tax ? [`3) ${tax}`] : []),
    `${tax ? 4 : 3}) Payment received so far is Rs. ${indian(bill.paid)}, last on ${on.dash(bill.paidOn)}.`,
  ];
  const pages: Line[][] = [[
    [[50, 'Print message'], [400, `Printed on ${on.slash(later(sent, 1))}`]], `Subject: Re: Verification of bill no. ${bill.number}`, `From: ${PEOPLE[n % PEOPLE.length]} <${us}>`, `To: ${them}`,
    `Date: ${on.mail(sent)} at ${d.between(10, 11)}:${two(d.upTo(60))} AM`, '', n % 2 ? 'Dear Sir,' : 'Respected Sir / Madam,', ...body, '',
    'Thanks and regards,', PEOPLE[n % PEOPLE.length]!, `For ${bill.seller.name}`, `Phone ${bill.seller.phone}${told.tax && bill.tax ? `   GSTIN ${bill.tax}` : ''}`, '',
    `On ${on.mail(asked)}, ${them} wrote:`, `> We have received a copy of your bill no. ${bill.number}${told.date && bill.paper.truth.invoiceDate ? ` dt. ${on.slash(bill.date)}` : ''}`,
    `> for Rs. ${bill.total % 100 ? bare(bill.total) : `${bill.total / 100}/-`} in the name of ${bill.buyer.name}.`,
    '> Please tell us whether this bill was made by you and what its correct amount is.', `> Our file no. ${d.between(110, 990)}/2026`,
  ]];
  return answered(bill, 'reply-email', pages, look, total, totalText, told);
};

// ---- 7. The seller's ledger, sent as a confirmation of account --------------------------------------------------------------

const ledger: Answer = (bill, total, n, d) => {
  const look: Look = { font: 'Helvetica', size: 9.5, lineGap: 21 };
  const told = { tax: n % 3 !== 2, date: true, scope: n % 2 === 0 };
  const [year, month] = bill.date;
  const [start, end]: [Day, Day] = [[year, month, 1], later([month === 12 ? year + 1 : year, (month % 12) + 1, 1], -1)];
  const [owed, slip] = [bill.old + total, d.between(41, 960)];
  const scope = !told.scope || !bill.scope ? '' : bill.scope === 'INCLUSIVE' ? '(bill value with GST)' : '(without GST, RCM)';
  const cells = (day: string, what: string, kind: string, number: string, debit: number | string, credit: number | string): Line => [
    ...([[45, day], [100, what], [222, kind], [268, number]] as Cell[]).filter(([, text]) => text),
    ...([[470, debit], [550, credit]] as Array<[number, number | string]>).filter(([, sum]) => sum !== '').map(([edge, sum]) => right(edge, typeof sum === 'number' ? indian(sum) : sum, look))];
  const rows: Line[] = n % 2 ? [
    // With a running balance after every entry.
    [[45, 'Date'], [100, 'Vch. No.'], [235, 'Narration'], right(400, 'Dr.', look), right(470, 'Cr.', look), right(550, 'Balance', look)],
    [[45, on.book(start)], [235, 'Balance b/f'], right(550, `${indian(bill.old)} Dr`, look)],
    [[45, on.book(bill.date)], [100, named(bill)], [235, 'Bill raised'], right(400, indian(total), look), right(550, `${indian(owed)} Dr`, look)],
    [[45, on.book(bill.paidOn)], [100, `R-${slip}`], [235, 'Received by bank'], right(470, indian(bill.paid), look), right(550, `${indian(owed - bill.paid)} Dr`, look)],
    [[45, on.book(end)], [235, 'Balance c/f'], right(550, `${indian(owed - bill.paid)} Dr`, look)],
  ] : [
    cells('Date', 'Particulars', 'Vch Type', 'Vch No.', 'Debit', 'Credit'), cells(on.book(start), 'To Opening Balance', '', '', bill.old, ''),
    cells(on.book(bill.date), 'To Sales Account', 'Sales', named(bill), total, ''), ...(scope ? [[[110, scope]] as Line] : []), cells(on.book(bill.paidOn), 'By Bank Account', 'Receipt', `${slip}`, '', bill.paid),
    cells('', '', '', '', owed, bill.paid), cells('', 'By Closing Balance', '', '', '', owed - bill.paid), cells('', '', '', '', owed, owed),
  ];
  const pages: Line[][] = [[
    middle(bill.seller.name, look), middle(bill.seller.address, look), ...(told.tax && bill.tax ? [middle(`GSTIN/UIN: ${bill.tax}`, look)] : []), middle(n % 2 ? 'STATEMENT AND CONFIRMATION OF ACCOUNT' : 'CONFIRMATION OF ACCOUNTS', look),
    [[45, 'To,'], [410, `Dated: ${on.bookLong([2026, 12, d.between(5, 18)])}`]], [[45, bill.buyer.name]], [[45, bill.buyer.place]], '',
    [[45, `Sub: Your account in our books from ${on.bookLong(start)} to ${on.bookLong(end)}`]],
    ...wrap(`Dear Sir/Madam, as asked by you we give below the entries of our Bill No. ${named(bill)} from our ledger. Our voucher number is the same as our bill number. All amounts are in Rs.`, look, 500).map((part): Line => [[45, part]]),
    '', ...rows, '', ...wrap(`Balance due from you: Rs. ${indian(owed - bill.paid)} (Rupees ${words(owed - bill.paid)})`, look, 500).map((part): Line => [[45, part]]),
    [[45, 'We confirm that the above entries are true as per our books.']], [[45, 'If we do not hear from you in 15 days the balance will be taken as agreed.']], '',
    [[45, 'Confirmed by party (sign and seal)'], [350, `For ${bill.seller.name}`]], '', [[350, 'Authorised Signatory']],
  ]];
  return answered(bill, 'ledger-confirmation', pages, look, total, indian(total), { ...told, scope: told.scope && Boolean(scope) });
};

// ---- 8. A stamped letter in Hindi or in two languages ------------------------------------------------------------------------

const letter: Answer = (bill, total, n, d) => {
  const look: Look = { font: 'Helvetica', size: 10.5, lineGap: 23 };
  const told = { tax: n % 4 !== 3, date: true, scope: n !== 5 };
  const [asked, sent]: [Day, Day] = [[2026, 12, d.between(2, 7)], [2026, 12, d.between(8, 16)]];
  const rest = total - bill.paid;
  const totalText = n % 2 ? indian(total) : slash(total);
  const scoped = told.scope ? bill.scope : undefined;
  const body: Line[] = n % 3 === 0 ? [
    ...wrap(`आपके पत्र दिनांक ${on.slash(asked)} के संदर्भ में लेख है कि बिल क्रमांक ${named(bill)} दिनांक ${on.slash(bill.date)} हमारी फर्म द्वारा जारी किया गया है। हमारे बही खाते के अनुसार इस बिल की कुल राशि रु. ${totalText} (${
      hindiWords(total)}) है।${scoped === 'INCLUSIVE' ? ' इस राशि में जी.एस.टी. सम्मिलित है।' : scoped === 'EXCLUSIVE' ? ' इस राशि में जी.एस.टी. सम्मिलित नहीं है, वह आपके द्वारा अलग से देय है।' : ''}`, look, 480),
    ...wrap(`इस बिल के पेटे दिनांक ${on.slash(bill.paidOn)} को रु. ${indian(bill.paid)} प्राप्त हुए हैं एवं रु. ${indian(rest)} लेना शेष है।`, look, 480),
  ] : n % 3 === 1 ? [
    ...wrap(`With reference to your letter dated ${on.slash(asked)}, यह प्रमाणित किया जाता है कि Bill No. ${named(bill)} dated ${on.slash(bill.date)} हमारे द्वारा ही issue किया गया था. Office copy के अनुसार बिल का Total Amount Rs. ${
      totalText} है (Rupees ${words(total)}).${scoped === 'INCLUSIVE' ? ' यह amount GST सहित है.' : scoped === 'EXCLUSIVE' ? ' इसमें GST शामिल नहीं है, GST आपको RCM में देना है.' : ''}`, look, 480),
    ...wrap(`Payment received: Rs. ${indian(bill.paid)} on ${on.slash(bill.paidOn)}. Balance: Rs. ${indian(rest)}.`, look, 480),
  ] : [
    ...wrap(`आपके पत्र दिनांक ${on.slash(asked)} के उत्तर में निम्न जानकारी हमारी कार्यालय प्रति के अनुसार प्रमाणित की जाती है :`, look, 480), '',
    [[70, 'बिल क्रमांक'], [270, named(bill)]], [[70, 'बिल का दिनांक'], [270, on.hindi(bill.date)]], [[70, 'बिल की कुल राशि'], [270, `₹ ${totalText}`]],
    ...(scoped ? [[[70, 'जी.एस.टी.'], [270, scoped === 'INCLUSIVE' ? 'कुल राशि में सम्मिलित' : 'कुल राशि में सम्मिलित नहीं (आर.सी.एम.)']] as Line] : []),
    [[70, 'अब तक प्राप्त राशि'], [270, `₹ ${indian(bill.paid)}`]], [[70, 'शेष राशि'], [270, `₹ ${indian(rest)}`]],
  ];
  const seal = later(sent, d.between(1, 3));
  const pages: Line[][] = [[
    middle(bill.seller.name, look), middle(`${bill.seller.address}   मो. ${bill.seller.phone}`, look), ...(told.tax && bill.tax ? [middle(`GSTIN ${bill.tax}`, look)] : []), '',
    [[50, `पत्र क्रमांक / Ref. ${d.between(12, 480)}/2026-27`], [380, `दिनांक ${on.slash(sent)}`]],
    [[50, 'प्रति,'], [400, 'RECEIVED']], [[50, bill.buyer.name], [400, `${two(seal[2])} DEC 2026`]], [[50, bill.buyer.place], [400, `Inward No. ${d.between(1010, 4990)}`]], '',
    `विषय : बिल क्रमांक ${bill.number} की पुष्टि बाबत।`, 'महोदय,', ...body, '',
    [[50, 'धन्यवाद।'], [370, 'भवदीय']], [[330, `वास्ते ${bill.seller.name}`]], [[90, '( मोहर / SEAL )']], [[70, bill.seller.address.split(',').at(-1)!.trim()], [370, 'अधिकृत हस्ताक्षर']],
  ]];
  return answered(bill, 'stamped-hindi-letter', pages, look, total, totalText, { ...told, scope: Boolean(scoped) });
};

// ---- All together --------------------------------------------------------------------------------------------------

/** Another total than that of the bill: a much smaller one, or one in which two neighbouring figures have changed places. */
function another(bill: Bill, far: boolean, d: Dice): number {
  const taken = new Set([bill.total, ...bill.sums]);
  const paise = bill.total % 100;
  const figures = [...String(Math.floor(bill.total / 100))];
  if (!far) {
    for (let at = figures.length - 2; at >= 1; at--) {
      if (figures[at] === figures[at + 1]) continue;
      const swapped = [...figures];
      [swapped[at], swapped[at + 1]] = [figures[at + 1]!, figures[at]!];
      const other = Number(swapped.join('')) * 100 + paise;
      if (!taken.has(other)) return other;
    }
  }
  for (;;) {
    const other = Math.floor(share(bill.total, d.between(52, 84)) / 1000) * 1000 + paise;
    if (!taken.has(other)) return other;
  }
}

export function heldOutPapers2(seed: number): { papers: Paper[]; pairs: Pair[] } {
  const d = dice(seed);
  const bills = [cashMemo, freightBill, eInvoice, runningBill, hindiBill].map((make) => Array.from({ length: EACH }, (_, i) => make(i, d)));
  const answers: Answer[] = [mail, ledger, letter];
  const written = [0, 0, 0];
  const replies: Paper[] = [];
  const pairs: Pair[] = [];
  bills.forEach((family, f) => family.forEach((bill, i) => {
    // Every kind of bill is answered in all three ways. In every kind two of the five answers name another total.
    const [kind, far, near] = [(f + i) % answers.length, i === f, i === (f + 2) % EACH];
    const total = far || near ? another(bill, far, d) : bill.total;
    const reply = answers[kind]!(bill, total, written[kind]!++, d);
    replies.push(reply);
    pairs.push({ id: `${bill.id}-answered`, family: bill.family, invoice: bill.id, source: reply.id, expect: total === bill.total ? 'SUPPORTED' : 'CONTRADICTED' });
  }));
  return { papers: [...bills.flat().map((bill) => bill.paper), ...replies.sort((a, b) => a.family.localeCompare(b.family))], pairs };
}
