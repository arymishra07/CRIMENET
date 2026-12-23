/** Older forms of the police report, filled in by hand: known by their numbered items. Every page here is made up. */
import { describe, expect, it } from 'bun:test';
import papers from '../../../test/fixtures/finance/read-documents.json';
import { hasComplaintTitle } from './complaint-title.js';
import { isFirForm } from './fir-form.js';
import { itemsTogether } from './fir-items.js';

/** The print of an older form of a state; what is written by hand is left out, or given as a reader guesses it. */
const PRINT = `P.D. FORM NO. 27 FIRST INFORMATION REPORT 40417
(First Information of a Cognizable Crime Reported Under Section 154, Cr.P.C. at P.S.)
1. District Nomunapur P.S. Kalpnik Year 2017 F.I.R. No. ae Date 4
2. (i) Act Ld Sections eq 7
3. (a) Occurrence of Offence : Day Date from Date to
(b) Information received at P.S. : Date Time
(c) General Diary Reference : Entry No. Time
4. Type of Information : Written / Oral
5. Place of Occurrence : (a) Direction and Distance from P.S.
(c) In case outside the limit of this Police Station, then Name of P.S.
6. Complainant / Informant : (a) Name
7. Details of known / suspected / unknown accused with full particulars
8. Reasons for delay in reporting by the Complainant / Informant
9. Particulars of properties stolen / involved (Attach separate sheet, if required)
10. Total value of properties stolen / involved
11. Inquest Report / U.D. Case No., if any
12. F.I.R. Contents (Attach separate sheets, if required)
13. Action taken : Since the above report reveals commission of offence(s)`;

const RELATED: Record<string, string> = {
  'a letter about one': 'Subject: Status of my case\nPlease send me a copy of the First Information Report recorded under section 154 on my complaint.',
  'a charge sheet': `FINAL FORM / REPORT\n(Under Section 173 Cr.P.C.)\n1. District Nomunapur P.S. Kalpnik Year 2017 F.I.R. No. 42 Date 4.5.2017
2. Final Report / Charge Sheet No. 17\n6. Name of Complainant / Informant\n8. Particulars of properties / articles / documents recovered\n11. Particulars of accused persons charge-sheeted`,
  'a seizure memo': `PROPERTY SEARCH AND SEIZURE FORM\nDistrict Nomunapur P.S. Kalpnik Year 2017 F.I.R. No. 42\nProperty seized / recovered : stolen / unclaimed\nPlace from where seized\nThe above mentioned property was packed and sealed`,
  'details of a place': `CRIME DETAIL FORM\nDistrict Nomunapur P.S. Kalpnik F.I.R. No. 42\nPlace of Occurrence (a) Direction and Distance from P.S.\nParticulars of properties stolen\nTotal value of properties stolen`,
  'an insurance claim': 'CLAIM FORM FOR THEFT\nWas the police informed? FIR No.\nTotal value of property lost\nReasons for delay in reporting, if any\nSignature of the insured',
  'a judgment': `The First Information Report was recorded under section 154 Cr.P.C. on the statement of the complainant, informant in this case.
The inquest report and the post mortem report were proved. The reasons for the delay were explained. ${'The witness was cross-examined at length. '.repeat(200)}
The occurrence of the offence was seen by nobody. ${'The witness was cross-examined at length. '.repeat(200)} The particulars of the property and the total value of the property are in Exhibit 9.
The statement was read over to the witness. The matter was argued on the point of jurisdiction.`,
  'a covering letter': 'To the Manager\nEnclosures:\n1. First Information Report\n2. Statement of account\nKindly acknowledge.',
};

describe('an older form of the police report', () => {
  it('is known by its items, also when the title was lost', () => {
    expect(itemsTogether(PRINT)).toBeGreaterThan(12);
    expect(isFirForm(PRINT)).toBe(true);
    expect(isFirForm(PRINT.split('\n').slice(2).join('\n'))).toBe(true);
  });

  it('is known from what a reader makes of a poor page', () => {
    expect(isFirForm('~ INFORMATION REPOR\n(c) General Diary Referehce : En\n6. Complainant / Informant (2) Narne\n(c) in case outside the limit of this Police Station,\n8. Reasons for delay m\n_ Inquest Report / U.D. Case No, i')).toBe(true);
    expect(isFirForm('FIRST INFORMATION REPORT\nae complainant / Informant\n1 Inquest Report/U.D. Case')).toBe(true);
  });

  it('is known by its title with the number of the form and of the sheet beside it', () => {
    for (const line of ['P.D. FORM NO. 27 FIRST INFORMATION REPORT 40417', 'x.D. FORM NO, 27 FIRST INFORMATION REPORT - 40417', 'FIRST INFORMATION REPORT 40417', 'FIRST INFORMATION REPORT .. 4041']) {
      expect(hasComplaintTitle([line, 'nothing else could be read'])).toBe(true);
    }
  });

  it.each(Object.entries(RELATED))('is not seen in %s', (_name, text) => {
    expect(isFirForm(text)).toBe(false);
    expect(hasComplaintTitle(text.split('\n'))).toBe(false);
  });

  it.each(Object.entries(papers))('is not seen in the invented paper %s', (_name, { pages }) => {
    expect(itemsTogether(pages.flatMap(({ words }) => words.map(({ text }) => text)).join(' '))).toBe(0);
  });
});
