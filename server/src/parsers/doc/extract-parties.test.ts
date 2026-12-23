import { describe, expect, it } from 'bun:test';
import { extractParties } from './extract-parties.js';
import { extractStructuredFields } from './extract-structured-fields.js';

const phonesOf = (text: string) => Object.fromEntries(extractParties(text).map((p) => [p.name, p.phones]));

describe('numbers a form lists under a person', () => {
  it('leaves an alias or a relative out of the name, in Hindi too', () => {
    const names = (text: string) => extractParties(text).map(({ name }) => name);
    expect(names('Accused: Ramesh Kumar @ Ramu')).toEqual(['Ramesh Kumar']);
    expect(names('नाम : रमेश कुमार पुत्र रामलाल')).toEqual(['रमेश कुमार']);
    expect(names('नाम : सीता देवी पत्नी मोहन लाल')).toEqual(['सीता देवी']);
  });

  it('does not take "unknown" in Hindi or Gujarati for a name', () => {
    expect(extractParties('नाम : अज्ञात\nमोबाइल : 98200 11223')).toEqual([]);
    expect(extractParties('નામ : અજ્ઞાત\nનામ : કમલ શાહ').map((p) => p.name)).toEqual(['કમલ શાહ']);
  });

  it('keeps each person with their own number, account and vehicle', () => {
    const parties = extractParties(`FIRST INFORMATION REPORT
6. Complainant / Informant :
(a) Name : Kavita Rao
(b) Father's Name : Mohan Rao
(c) Address : 12, MG Road,
Near Shiv Mandir, Pune
(d) Mobile No. : 98200 11223
7. Details of accused :
(a) Name : Ravi Kumar
(b) Phone Number : +91-9876543210
(c) Bank Account No. : 1234 5678 9012
(d) IFSC Code : HDFC0001234
(e) Vehicle Registration No. : DL-3C-AB-1234`);

    expect(parties).toEqual([
      { name: 'Kavita Rao', phones: ['+919820011223'], accounts: [], vehicles: [] },
      {
        name: 'Ravi Kumar',
        phones: ['+919876543210'],
        accounts: [{ accountNumber: '123456789012', ifsc: 'HDFC0001234' }],
        vehicles: ['DL3CAB1234'],
      },
    ]);
  });

  it('reads two fields printed on one line', () => {
    expect(phonesOf('Name : Ravi Kumar    Mobile : 9876543210')).toEqual({ 'Ravi Kumar': ['+919876543210'] });
  });

  it('reads a number written in the same field as the name', () => {
    expect(phonesOf('Accused: Ravi Kumar s/o Ram Kumar, aged 32, Mob. 9876543210')).toEqual({ 'Ravi Kumar': ['+919876543210'] });
  });

  it('gives no number to anyone when a field names two people', () => {
    expect(phonesOf('Accused: Ravi Kumar, Sunil Verma, Mob 9876543210')).toEqual({ 'Ravi Kumar': [] });
    expect(phonesOf('Accused: Ravi Kumar s/o Ram and Sunil Verma, Mob 9876543210')).toEqual({ 'Ravi Kumar': [] });
    expect(phonesOf('Accused: Ravi Kumar, Mob 9876543210, Sunil Verma, Mob 9811122233')).toEqual({ 'Ravi Kumar': [] });
  });

  it('does not carry a number past prose or a new heading', () => {
    expect(phonesOf('Name : Ravi Kumar\nThe witness then called the control room.\nPhone : 9876543210')).toEqual({ 'Ravi Kumar': [] });
    expect(phonesOf('Name : Ravi Kumar\nProperty stolen :\nMobile number : 9876543210')).toEqual({ 'Ravi Kumar': [] });
  });

  it("leaves out a relative's, a station's or a stolen phone", () => {
    const text = "Name : Ravi Kumar\nFather's mobile : 9876543210\nPolice station phone : 9876543211\nStolen mobile no. : 9876543212";
    expect(phonesOf(text)).toEqual({ 'Ravi Kumar': [] });
  });

  it('leaves out the officer who signed the report', () => {
    expect(extractParties('Name : Ramesh Patil\nRank : Sub-Inspector\nMobile : 9876543210')).toEqual([]);
  });

  it('leaves out unknown people and companies', () => {
    expect(extractParties('Name of accused : Unknown\nMobile : 9876543210')).toEqual([]);
    expect(extractParties('Account holder name : Shree Traders\nAccount number : 123456789012')).toEqual([]);
  });

  it('reads Hindi, Marathi and Gujarati forms', () => {
    expect(phonesOf('नाम : रवि कुमार\nमोबाइल नंबर : 9876543210')).toEqual({ 'रवि कुमार': ['+919876543210'] });
    expect(phonesOf('पूर्ण नाव : सुनील पाटील\nमोबाईल क्रमांक : 9811122233')).toEqual({ 'सुनील पाटील': ['+919811122233'] });
    expect(phonesOf('નામ : રમેશ પટેલ\nમોબાઇલ નંબર : 9811122234')).toEqual({ 'રમેશ પટેલ': ['+919811122234'] });
  });

  it('takes nothing from a statement written as prose', () => {
    expect(extractParties('I saw Ravi Kumar near the shop. He called me from 9876543210.\nTime: 10:00 PM.')).toEqual([]);
  });

  it('is saved with the other fields of the form, and only when there is something to save', () => {
    expect(extractStructuredFields('Name : Ravi Kumar\nMobile : 9876543210').recognizedFields.parties?.[0]?.phones).toEqual(['+919876543210']);
    expect(extractStructuredFields('District : Pune').recognizedFields).not.toHaveProperty('parties');
  });
});
