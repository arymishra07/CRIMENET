/** The title of a complaint on the first page: a line of its own at the top, and never a word inside another paper. */
import { describe, expect, it } from 'bun:test';
import papers from '../../../test/fixtures/finance/read-documents.json';
import { linesOf } from '../../finance/page-layout.js';
import { hasComplaintTitle } from './complaint-title.js';

const page = (...lines: string[]) => ['Model Town, Samplepur', ...lines, 'On 5 December 2026 my bag was taken near the market.'];

describe('the title of a complaint', () => {
  it.each([
    'FIRST INFORMATION REPORT', 'First Information Report (Under Section 173 B.N.S.S.)', 'F.I.R.', 'COMPLAINT', 'Written complaint', 'POLICE COMPLAINT', 'Complaint Letter',
    'Complaint application:', 'Copy of the complaint', 'Complaint under section 173 of the BNSS', 'Subject: Complaint about a theft of money', 'Sub: Written complaint against unknown persons',
    'Subject - Request to register an FIR', 'शिकायत पत्र', 'लिखित शिकायत', 'तहरीर', 'प्रथम सूचना रिपोर्ट', 'विषय: मोबाइल चोरी की शिकायत', 'विषय - प्राथमिकी दर्ज करने हेतु', 'तक्रार अर्ज', 'फिर्याद', 'प्रथम खबर अहवाल',
    'विषय: चोरीबाबत तक्रार', 'ફરિયાદ', 'લેખિત ફરિયાદ', 'વિષય: ચોરીની ફરિયાદ',
  ])('is seen in %p', (title) => expect(hasComplaintTitle(page(title))).toBe(true));

  it.each([
    'Tax invoice', 'Our reply to your complaint of 3 December', 'Reference: FIR No. 42 of 2026, Model Town', 'The customer made a complaint about the delivery', 'Complaints desk: 1800 000 000',
    'Subject: Reply to complaint no. 4711', 'Subject: Complaint no. 4711 has been closed', 'No complaint was received', 'Subject: Statement of account', 'शिकायत संख्या 4711 का निपटारा', 'Complaint box', 'Seizure memo',
  ])('is not seen in %p', (line) => expect(hasComplaintTitle(page(line))).toBe(false));

  it('is looked for at the top of the page only', () => {
    expect(hasComplaintTitle([...Array(30).fill('A line of a letter of the bank'), 'COMPLAINT'])).toBe(false);
    expect(hasComplaintTitle([])).toBe(false);
  });

  it.each(Object.entries(papers))('is not seen on the invented paper %s', (_name, { pages }) => {
    for (const page of pages) expect(hasComplaintTitle(linesOf(page as never).map((line) => line.map(({ text }) => text).join(' ')))).toBe(false);
  });
});
