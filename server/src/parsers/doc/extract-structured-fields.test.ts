import { describe, it, expect } from 'bun:test';
import { extractStructuredFields } from './extract-structured-fields.js';

describe('Structured Field Extractor (FIR format)', () => {
  it('correctly extracts FIR fields with offsets and keeps them in narrative text', () => {
    const rawText = `First Information Report
1. District: Pune
2. Police Station : Shivaji Nagar
3. Year : 2026
4. FIR No. : FIR-12345
Unknown Unrecognized : some value
Incident Description:
This is the narrative text. It spans multiple lines.
He said: "I am innocent!"
`;

    const result = extractStructuredFields(rawText);
    
    expect(result.recognizedFields.district?.value).toBe('Pune');
    expect(result.recognizedFields.policeStation?.value).toBe('Shivaji Nagar');
    expect(result.recognizedFields.year?.value).toBe('2026');
    expect(result.recognizedFields.firNumber?.value).toBe('FIR-12345');
    
    expect(result.unrecognizedFields['Unknown Unrecognized']?.value).toBe('some value');
    
    // We decided to keep them in narrative because offsets depend on the original text
    expect(result.narrativeText).toContain('1. District: Pune');
    expect(result.narrativeText).toContain('This is the narrative text. It spans multiple lines.');
    expect(result.narrativeText).toContain('He said: "I am innocent!"');
    
    // Check offsets
    const districtInfo = result.recognizedFields.district!;
    const extractedText = rawText.substring(districtInfo.startOffset, districtInfo.endOffset);
    expect(extractedText).toBe('Pune');
  });

  it('handles purely unstructured documents without breaking', () => {
    const rawText = `This is a witness statement.
I saw the suspect run away.
Time: 10:00 PM.`;

    const result = extractStructuredFields(rawText);
    
    expect(Object.keys(result.recognizedFields).length).toBe(0);
    // Time is added to unrecognized, which is fine because it matches `<label>: <value>`
    expect(result.unrecognizedFields['Time']?.value).toBe('10:00 PM.');
  });

  it('correctly extracts Hindi labels', () => {
    const rawText = `जिला : पुणे
पुलिस स्टेशन : शिवाजी नगर`;

    const result = extractStructuredFields(rawText);
    
    expect(result.recognizedFields.district?.value).toBe('पुणे');
    expect(result.recognizedFields.policeStation?.value).toBe('शिवाजी नगर');
  });
});
