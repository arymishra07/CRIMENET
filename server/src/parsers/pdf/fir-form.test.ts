/** The layout is that of the printed NCRB form; every name, number and place is made up. */
import { describe, expect, it } from 'bun:test';
import type { PageText } from '../types.js';
import { chunkPages } from './chunk-pages.js';
import { readFirForm, splitFirPages } from './fir-form.js';

const HEADING = 'N.C.R.B (एन.सी.आर.बी)';
const page = (pageNumber: number, text: string, tables: unknown[] = []): PageText => ({ pageNumber, totalPages: 4, text, tables });

const ACTS = [['S.No.\n(क्र.सं.)', 'Acts (अधिनियम)', 'Sections (धारा(एँ))'], ['1', 'भारतीय न्याय संहिता (बी\nएन एस), 2023', '303(2)']];
const ACCUSED_HEADING = ['S. No.\n(क्र.सं.)', 'Name (नाम)', 'Alias\n(उपनाम)', "Relative's\nName (रिश्तेदार\nका नाम)", 'Present Address\n(वर्तमान पता)'];
const PROPERTY = [['S.No.', 'Property Category', 'Property Type', 'Description', 'Value(In\nRs/-)'], ['1', 'वाहन', 'मोटर साइकिल', '', '40000']];

function form({ district = 'P.S. (थाना): नमूनापुर Year (वर्ष): 2025\nकाल्पनिकनगर', accused = [] as unknown[][], phone = '91-9876501234' } = {}): PageText[] {
  return [
    page(1, `${HEADING}
FIRST INFORMATION REPORT
(Under Section 173 B.N.S.S)
1. District/Unit (जिला/इकाई): ${district}
FIR No. (प्र.सू.रि. सं.): 0042 Date and Time of FIR (प्र.सू.रि. की दिनांक
और समय): 05/02/2025 18:30 घंटे
2. S.No. Acts (अधिनियम) Sections (धारा(एँ))
3. (a) Occurrence of offence (अपराध की घटना):
1 Day (दिन): मंगलवार Date from (दिनांक से): Date To (दिनांक
04/02/2025 तक): 05/02/2025
Time Period (समय Time From (समय से): Time To (समय
अवधि): पहर 1 21:00 बजे तक): 06:00 बजे
(b) Information received at P.S. (थाना Date (दिनांक): Time (समय):
जहां सूचना प्राप्त हुई): 05/02/2025 18:10 बजे
1`, [ACTS]),
    page(2, `${HEADING}
5. Place of Occurrence (घटनास्थल):
(b) Address (पता): बस अड्डे के पास, ,
(c) In case, outside the limit of this Police Station, then Name of P.S.
6. Complainant / Informant (शिकायतकर्ता / सूचनाकर्ता):
(a) Name (नाम): आशा देवी
(b) Father's Name (पिता का नाम): रामदीन
(j)Phone number (दूरभाष सं.): Mobile (मोबाइल सं.): ${phone}
7. Details of known / suspected / unknown accused with full particulars (ज्ञात /
संदिग्ध / अज्ञात अभियुक्त का पूरे विवरण सहित वर्णन):
2`, [[ACCUSED_HEADING, ...accused.slice(0, 1)]]),
    page(3, `${HEADING}
9. Particulars of properties of interest (संबन्धित सम्पत्ति का विवरण):
12. First Information contents (प्रथम सूचना तथ्य):
सेवा में, थाना प्रभारी, निवेदन है कि मेरी मोटर साइकिल
3`, [accused.slice(1), PROPERTY].filter((table) => table.length > 0)),
    page(4, `${HEADING}
कल रात चोरी हो गई।
13. Action taken: Since the above information reveals commission of offence(s)
(2) Directed (Name of I.O.) (जांच अधिकारी का नाम): सुरेश नमूना Rank (पद): उपनिरीक्षक
14. Signature of the complainant Name (नाम): सुरेश नमूना`),
  ];
}

const NAMED = [
  ['1', 'मोहन लाल', '', 'पिता का नाम :\nसोहन लाल', '1.\nकाल्पनिकनगर'],
  ['2', 'दिनेश अज्ञात', '', 'पिता का नाम :\nअज्ञात', '1.\nअज्ञात'],
  ['3', 'अज्ञात', '', '', '1. अज्ञात'],
];

describe('the printed First Information Report', () => {
  it('reads the fields although each label is in two languages and runs over lines', () => {
    const fields = readFirForm(form({ accused: NAMED }))!;
    const values = Object.fromEntries(Object.entries(fields).filter(([key]) => key !== 'parties').map(([key, field]) => [key, (field as { value: string }).value]));

    expect(values).toEqual({
      district: 'काल्पनिकनगर',
      policeStation: 'नमूनापुर',
      year: '2025',
      firNumber: '0042',
      actsAndSections: 'भारतीय न्याय संहिता (बी एन एस), 2023: 303(2)',
      occurrenceDetails: '04/02/2025 21:00 to 05/02/2025 06:00; बस अड्डे के पास',
      informant: 'आशा देवी',
      accusedParticulars: 'मोहन लाल; दिनेश',
      contents: 'सेवा में, थाना प्रभारी, निवेदन है कि मेरी मोटर साइकिल कल रात चोरी हो गई।',
    });
  });

  it('names the complainant and the accused, also from a table that runs on, and nobody else', () => {
    // Not the fathers, not the officer who signed, not "unknown".
    expect(readFirForm(form({ accused: NAMED }))!.parties).toEqual([
      { name: 'आशा देवी', phones: ['+919876501234'], accounts: [], vehicles: [] },
      { name: 'मोहन लाल', phones: [], accounts: [], vehicles: [] },
      { name: 'दिनेश', phones: [], accounts: [], vehicles: [] },
    ]);
  });

  it('says nothing about an accused nobody knows, or a phone number the police masked', () => {
    const fields = readFirForm(form({ accused: [NAMED[2]!], phone: '91-98765XXXXX' }))!;
    expect(fields.accusedParticulars).toBeUndefined();
    expect(fields.parties).toEqual([{ name: 'आशा देवी', phones: [], accounts: [], vehicles: [] }]);
  });

  it('reads a district printed on the same line as its label', () => {
    expect(readFirForm(form({ district: 'नमूना P.S. (थाना): नमूनापुर Year (वर्ष): 2025' }))!.district?.value).toBe('नमूना');
  });

  it('still reads the form when a picture reader got some brackets and full stops wrong', () => {
    const misread = form({ accused: NAMED }).map((p) => ({
      ...p,
      text: p.text
        .replace('N.C.R.B', 'N.CRB').replaceAll('P.S.', 'PS.').replace('(b) Father', '(0) Father')
        .replace('(c) In case', '(Q In case').replace('(j)Phone', '(10976'),
    }));
    expect(readFirForm(misread)).toMatchObject({
      policeStation: { value: 'नमूनापुर' },
      informant: { value: 'आशा देवी' },
      occurrenceDetails: { value: '04/02/2025 21:00 to 05/02/2025 06:00; बस अड्डे के पास' },
      parties: [{ name: 'आशा देवी', phones: ['+919876501234'] }, { name: 'मोहन लाल' }, { name: 'दिनेश' }],
    });
  });

  it('leaves every other document alone', () => {
    expect(readFirForm([page(1, 'A letter about a First Information Report')])).toBeNull();
    expect(readFirForm([page(1, 'N.C.R.B yearly statistics')])).toBeNull();
  });

  it('keeps the account apart from the printed form, and loses no text', async () => {
    const pages = form();
    const parts = splitFirPages(pages);
    const squash = (texts: string[]) => texts.join('').replace(/\s/g, '');
    expect(squash(parts.map((part) => part.text))).toBe(squash(pages.map((p) => p.text)));
    expect(parts.map((part) => `${part.pageNumber} ${part.section}`)).toEqual([
      '1 form', '2 form', '3 form', '3 contents', '4 form', '4 contents', '4 form',
    ]);

    const chunks = await chunkPages(parts);
    const onLastPage = chunks.filter((chunk) => chunk.metadata.page === 4);
    expect(onLastPage.map((chunk) => [chunk.metadata.chunkIndex, chunk.metadata.sectionPath])).toEqual([[0, 'form'], [1, 'contents'], [2, 'form']]);
  });
});
