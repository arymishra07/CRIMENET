/** What is proposed as a copy, and what only shares a form, a letterhead or a logo. */
import { describe, expect, it } from 'bun:test';
import { likeness, textPrint } from './near-copies.js';

const LETTERHEAD = `Delta Paper Works, 14 Mill Road, Rampur 244901. Phone 9000000001. GSTIN 09TEST1234A1Z5.
  Bank details for payment: Test Bank, account 000111222333, IFSC TEST0000001. Goods once sold will not be taken back.
  Interest is charged after thirty days. Subject to the jurisdiction of the courts of the district only. This is a computer invoice.`;
const invoice = (number: string, date: string, item: string, sum: string, total: string) =>
  `${LETTERHEAD} Tax invoice ${number} dated ${date} for ${item}. Quantity 340 reams. Amount before tax ${sum}. Total payable Rs ${total} only.`;
const R17 = invoice('R17', '12/06/2026', 'ledger paper of the ruled kind', '72,034', '85,000');

const contents = (text: string, picture: string | null = null) => ({ text: textPrint(text), picture });
const compare = (a: string, b: string) => likeness(contents(a), contents(b));

/** 256 bits as hexadecimal, with some of them turned over. */
const PICTURE = 'a5c3'.repeat(16);
const turned = (bits: number) => {
  const value = BigInt(`0x${PICTURE}`) ^ ((1n << BigInt(bits)) - 1n);
  return value.toString(16).padStart(64, '0');
};

describe('texts', () => {
  it('that are the same are a possible copy, whatever the spacing, case and digits', () => {
    const other = R17.toUpperCase().replace(/\s+/g, '\n').replace('85,000', '८५,०००');
    expect(compare(R17, other)).toMatchObject({ how: 'TEXT', same: true, onlyInFirst: [], onlyInSecond: [] });
  });

  it('with a changed sum are a possible copy, and the numbers that differ are named as written', () => {
    expect(compare(R17, R17.replace('85,000', '25,000'))).toMatchObject({ how: 'TEXT', same: false, onlyInFirst: ['85,000'], onlyInSecond: ['25,000'] });
  });

  it('are still found with some words misread', () => {
    const misread = R17.replace('Mill', 'Mi11').replace('courts', 'c0urts').replace('ruled', 'rulcd');
    expect(compare(R17, misread)).not.toBeNull();
  });

  it('on one form or letterhead with other facts are not', () => {
    const other = invoice('R18', '03/07/2026', 'brown envelopes in two sizes', '11,864', '14,000').replace('340', '900');
    expect(compare(R17, other)).toBeNull();
  });

  it('without numbers have to be almost the same word for word', () => {
    const letter = (name: string, story: string) => `To the officer in charge. Respectfully submitted that I, ${name}, live in the same house as my family.
      ${story} I request that action be taken according to law. I have read this and it is correct. Signed by me in front of two witnesses of the area.
      The copy was given to me free of cost and I have understood what is written in it.`;
    const first = letter('Asha', 'My shop was opened at night and goods were taken from the shelf.');
    expect(compare(first, letter('Ravi', 'The driver left with the vehicle and has not answered any call since then.'))).toBeNull();
    expect(compare(first, first.replace('Asha', 'Aasha'))).not.toBeNull();
  });

  it('too short to say anything are not compared', () => {
    expect(compare('Delta Paper Works', 'Delta Paper Works')).toBeNull();
    expect(compare('', '')).toBeNull();
  });
});

describe('papers of one form', () => {
  const receipt = ({ number = 'RR-104', date = '02/04/2026', month = 'April 2026' } = {}) => `Received with thanks from the tenant of the ground floor the monthly rent for ${month} in the sum of
    Rs 9,500 for the premises at 22 Canal Lane, Kalpanik Nagar 244902. Paid by bank transfer to account 000444555666. Receipt number ${number} dated ${date}.
    The tenant is responsible for the power bill and for minor repairs. This receipt is valid without a stamp up to the limit set by law. Kept in two copies, one for each side.`;
  const FIRST = receipt();

  it('with another number, date or period under the same label are not copies', () => {
    for (const other of [{ number: 'RR-105', date: '03/05/2026', month: 'May 2026' }, { number: 'RR-105' }, { month: 'May 2026', date: '03/05/2026' }]) {
      expect([other, compare(FIRST, receipt(other))]).toEqual([other, null]);
    }
    const unnumbered = (text: string) => text.replace(/Receipt number \S+ dated/, 'Signed on');
    expect(compare(unnumbered(FIRST), unnumbered(receipt({ month: 'May 2026' })))).toBeNull();
    expect(compare(unnumbered(FIRST), unnumbered(receipt({ date: '03/05/2026' })))).toBeNull();
  });

  it('in Hindi are told apart in the same way', () => {
    const paper = (number: string, date: string, month: string) => `भूतल के किरायेदार से माह ${month} का मासिक किराया ₹ ९,५०० धन्यवाद सहित प्राप्त हुआ। परिसर २२ नहर गली, काल्पनिक नगर २४४९०२।
      भुगतान बैंक खाता ०००४४४५५५६६६ में किया गया। रसीद संख्या ${number} दिनांक ${date}। बिजली का बिल और छोटी मरम्मत किरायेदार की जिम्मेदारी है। यह रसीद दो प्रतियों में बनाई गई है, एक प्रति प्रत्येक पक्ष के लिए।
      किसी भी विवाद की स्थिति में जिले का न्यायालय ही निर्णय करेगा और दोनों पक्ष उसे मानेंगे।`;
    expect(compare(paper('१०४', '०२/०४/२०२६', 'अप्रैल २०२६'), paper('१०५', '०३/०५/२०२६', 'मई २०२६'))).toBeNull();
    expect(compare(paper('१०४', '०२/०४/२०२६', 'अप्रैल २०२६'), paper('104', '02-04-2026', 'अप्रैल 2026'))).not.toBeNull();
  });

  it('are still found when they are one paper: scanned, written another way, printed again, or changed in one place', () => {
    const scan = FIRST.replace('tenant', 'tenaut').replace('premises', 'prernises').replace('minor', 'rninor');
    for (const same of [
      scan, scan.replace('RR-104', 'RR-1O4'), scan.replace('RR-104', 'RR-184'), scan.replace('02/04/2026', '02/04/2028'), // one digit misread
      receipt({ date: '2 April 2026' }), receipt({ date: '02-04-2026' }), FIRST.replace('Receipt number', 'Receipt No.'), FIRST.replace('9,500', '19,500'),
      receipt({ date: '03/04/2026' }), // the same receipt with its date changed: an officer has to see that
    ]) expect([same, compare(FIRST, same)]).toMatchObject([same, { how: 'TEXT' }]);
    const printed = (day: string) => `${FIRST} Printed on ${day} from the office computer.`;
    expect(compare(printed('11/12/2026'), printed('14/12/2026'))).not.toBeNull();
  });
});

describe('pictures', () => {
  const pictures = (a: string | null, b: string | null) => likeness(contents('', a), contents('', b));

  it('saved again or made smaller are a possible copy', () => {
    expect(pictures(PICTURE, turned(12))).toEqual(expect.objectContaining({ how: 'PICTURE', same: false }));
  });

  it('of other things, or with too little in them such as a logo on white paper, are not', () => {
    expect(pictures(PICTURE, turned(60))).toBeNull();
    expect(pictures(null, null)).toBeNull();
  });

  it('of two papers on one form are told apart by what is written on them', () => {
    const other = invoice('R18', '03/07/2026', 'brown envelopes in two sizes', '11,864', '14,000').replace('340', '900');
    expect(likeness(contents(R17, PICTURE), contents(other, PICTURE))).toBeNull();
    expect(likeness(contents(R17, PICTURE), contents(R17, turned(90)))).toMatchObject({ how: 'TEXT' });
  });
});
