/**
 * Two invented police reports on the national form, set by another PDF writer and with other values than the ones the
 * reader was tested with. The wording of the form is fixed by its publisher, so only the setting and the values are new.
 */
import PDFDocument from 'pdfkit';
import { buffer } from 'node:stream/consumers';
import { write } from './kit.js';

interface Report { district: string; station: string; number: string; registered: string; from: [string, string]; to: [string, string]; received: [string, string]; diary: string; acts: string[][]; name: string; father: string; phone: string; accused: string[] }

const REPORTS: Record<string, Report> = {
  'fir-other-values': {
    district: 'कल्पितपुर', station: 'नयाबाज़ार', number: '0317', registered: '19/08/2026 11:05', from: ['17/08/2026', '22:40'], to: ['17/08/2026', '23:15'], received: ['19/08/2026', '10:20'], diary: '011',
    acts: [['1', 'भारतीय न्याय संहिता (बी एन एस), 2023', '318(4)'], ['2', 'भारतीय न्याय संहिता (बी एन एस), 2023', '336(3)']],
    name: 'कमला बाई', father: 'सुखराम', phone: '91-9123450678', accused: ['गोपाल दास', 'मोहन लाल'],
  },
  'fir-time-open': {
    district: 'कल्पितपुर', station: 'पुरानी मंडी', number: '0009', registered: '02/03/2026 09:30', from: ['अज्ञात', ''], to: ['01/03/2026', ''], received: ['02/03/2026', '08:55'], diary: '004',
    acts: [['1', 'भारतीय न्याय संहिता (बी एन एस), 2023', '305']], name: 'रहीम शेख', father: 'करीम शेख', phone: '91-9988770011', accused: ['अज्ञात'],
  },
};

function table(pdf: PDFKit.PDFDocument, top: number, rows: string[][], widths: number[], hindiFont: string): number {
  const [left, height] = [50, 22];
    for (const row of rows) {
    let x = left;
    row.forEach((cell, i) => {
      pdf.rect(x, top, widths[i]!, height).stroke();
      write(pdf, cell, x + 4, top + 5, 'Helvetica', hindiFont);
      x += widths[i]!;
    });
    top += height;
  }
  return top + 8;
}

function draw(r: Report, font: string): Promise<Buffer> {
  const pdf = new PDFDocument({ size: 'A4', margin: 50 });
  pdf.fontSize(10);
  let top = 50;
  const line = (text: string) => {
    write(pdf, text, 50, top, 'Helvetica', font);
    top += 22;
  };
  line('N.C.R.B (एन.सी.आर.बी)');
  line('I.I.F.-I (एकीकृत जाँच फॉर्म -१)');
  line('FIRST INFORMATION REPORT');
  line('(Under Section 173 B.N.S.S)');
  line(`1. District/Unit (जिला/इकाई): ${r.district} P.S. (थाना): ${r.station} Year (वर्ष): 2026`);
  line(`FIR No. (प्र.सू.रि. सं.): ${r.number} Date and Time of FIR (प्र.सू.रि. की दिनांक और समय): ${r.registered}`);
  line('2.');
  top = table(pdf, top, [['S.No.', 'Acts (अधिनियम)', 'Sections (धारा(एँ))'], ...r.acts], [50, 280, 150], font);
  line('3. (a) Occurrence of offence (अपराध की घटना):');
  line(`Date from (दिनांक से): ${r.from[0]} Date To (दिनांक तक): ${r.to[0]}`);
  line(`Time From (समय से): ${r.from[1]} Time To (समय तक): ${r.to[1]}`);
  line(`(b) Information received at P.S. (थाना जहां सूचना प्राप्त हुई): Date (दिनांक): ${r.received[0]} Time (समय): ${r.received[1]}`);
  line(`(c) General Diary Reference (रोजनामचा संदर्भ): Entry No. (प्रविष्टि सं.): ${r.diary}`);
  line('4. Type of Information (सूचना का प्रकार): लिखित');
  line('6. Complainant / Informant (शिकायतकर्ता / सूचनाकर्ता):');
  line(`(a) Name (नाम): ${r.name}`);
  line(`(b) Father's Name (पिता का नाम): ${r.father}`);
  line(`(j) Phone number (दूरभाष सं.): Mobile (मोबाइल सं.): ${r.phone}`);
  line('7. Details of known / suspected / unknown accused with full particulars');
  top = table(pdf, top, [['S.No.', 'Name (नाम)', 'Alias (उपनाम)', "Relative's Name (रिश्तेदार का नाम)"], ...r.accused.map((name, i) => [String(i + 1), name, '', ''])], [50, 170, 100, 170], font);
  pdf.addPage().fontSize(10);
  top = 50;
  line('12. First Information contents (प्रथम सूचना तथ्य):');
  line('निवेदन है कि मेरे साथ धोखा हुआ और Rs. 62,500 ले लिए गए, जिसकी रसीद संलग्न है।');
  line('13. Action taken: Since the above information reveals commission of offence');
  pdf.end();
  return buffer(pdf);
}

export const drawReports = (font: string) => Promise.all(Object.entries(REPORTS).map(async ([id, report]) => ({ id, bytes: await draw(report, font) })));
