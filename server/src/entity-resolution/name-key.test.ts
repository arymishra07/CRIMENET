/** Who a form field lists. All names are invented. */
import { describe, expect, it } from 'bun:test';
import { namesListed } from './name-key.js';

const lists = (cases: Array<[string, string[]]>) => {
  for (const [field, names] of cases) expect([field, namesListed(field)]).toEqual([field, names]);
};

describe('a list of names', () => {
  it('gives each name once, as it was written', () => lists([
    ['1. Sunil Verma 2. Asha Devi', ['Sunil Verma', 'Asha Devi']], ['Smt. Kamla Bai & Sunil VERMA', ['Smt. Kamla Bai', 'Sunil VERMA']], ['सुनील वर्मा और आशा देवी', ['सुनील वर्मा', 'आशा देवी']],
    ['Anil Kumar Sharma', ['Anil Kumar Sharma']], ['', []],
  ]));

  it('has no place for somebody unknown', () => {
    lists([
      ['(1) Ganesh Patil, (2) Unknown', ['Ganesh Patil']], ['Unknown persons', []], ['UNKNOWN', []], ['Not known', []], ['unidentified person', []], ['Two unknown men, Ravi Das', ['Ravi Das']],
      ['Unknown accused s/o Ram Lal', []], ['N/A', []], ['Nil', []], ['अज्ञात', []], ['अज्ञात व्यक्ति', []], ['१. रमेश कुमार २. अज्ञात', ['रमेश कुमार']], ['एक अज्ञात चोर, रमेश कुमार', ['रमेश कुमार']],
      ['नामालूम', []], ['अज्ञात अभियुक्तगण', []], ['पता नहीं', []], ['Agyat', []], ['Agyat vyakti', []],
    ]);
    // Names that only begin like it.
    lists([['Nilesh Rao', ['Nilesh Rao']], ['Nila Das', ['Nila Das']], ['Unnati Shah', ['Unnati Shah']]]);
  });

  it('counts a name and its alias as one person', () => {
    lists([
      ['Ramesh Kumar @ Ramu, Dinesh Yadav', ['Ramesh Kumar', 'Dinesh Yadav']], ['Ramesh Kumar@Ramu', ['Ramesh Kumar']], ['Sunil Verma alias Sonu, Asha Devi', ['Sunil Verma', 'Asha Devi']],
      ['Sunil a.k.a. Sonu', ['Sunil']], ['सुनील उर्फ सोनू', ['सुनील']], ['रमेश @ रामू पुत्र सोहन', ['रमेश']], ['Ravi Das @ Unknown', ['Ravi Das']],
    ]);
  });

  it('parts a person from the relative named with them', () => {
    lists([
      ['Sunil Verma s/o Ram Lal', ['Sunil Verma']], ['Sunil Verma S/O. Ram Lal', ['Sunil Verma']], ['Sunil Verma S/o- Ram Lal', ['Sunil Verma']], ['Smt. Kamla Bai W/O. Hari Om', ['Smt. Kamla Bai']],
      ['Asha D/o Ram Lal', ['Asha']], ['Asha D / O Ram Lal', ['Asha']], ['Mohan Lal, son of Late Shri Sohan Lal', ['Mohan Lal']], ['Mohan Lal,s/o Sohan Lal', ['Mohan Lal']],
      ['रमेश कुमार पुत्र रामलाल', ['रमेश कुमार']], ['सीता देवी पत्नी मोहन लाल', ['सीता देवी']], ['गीता पुत्री श्याम', ['गीता']], ['रमेश कुमार पुत्र श्री रामलाल, सुरेश पुत्र मोहन', ['रमेश कुमार', 'सुरेश']],
      ['रमेश पिता सोहन', ['रमेश']], ['सीता पति राम', ['सीता']], ['रमेश सुपुत्र सोहन', ['रमेश']], ['रमेश पुत्र: सोहन', ['रमेश']], ['रमेश निवासी काल्पनिक नगर', ['रमेश']],
      ['Imran father Salim', ['Imran']], ['Imran C/o Salim', ['Imran']],
    ]);
    // Names that only begin like the word for a relative.
    lists([['पुत्रा कुमार', ['पुत्रा कुमार']], ['राम पतिराम', ['राम पतिराम']], ['Sonof Khan', ['Sonof Khan']], ['1. Father Thomas D\'Souza', ['Father Thomas D\'Souza']]]);
  });
});
