import { extractParties, type Party } from './extract-parties.js';

export type CanonicalFieldName = 
  | 'district'
  | 'policeStation'
  | 'year'
  | 'firNumber'
  | 'actsAndSections'
  | 'occurrenceDetails'
  | 'informant'
  | 'accusedParticulars'
  | 'properties'
  | 'contents';

export const FIELD_LABEL_MAP: Record<string, CanonicalFieldName> = {
  // English
  'district': 'district',
  'police station': 'policeStation',
  'ps': 'policeStation',
  'p.s.': 'policeStation',
  'year': 'year',
  'fir no.': 'firNumber',
  'fir number': 'firNumber',
  'acts and sections': 'actsAndSections',
  'acts & sections': 'actsAndSections',
  'occurrence of offence': 'occurrenceDetails',
  'occurrence details': 'occurrenceDetails',
  'information received at': 'occurrenceDetails',
  'complainant / informant': 'informant',
  'informant': 'informant',
  'details of known/suspected/unknown accused': 'accusedParticulars',
  'accused particulars': 'accusedParticulars',
  'accused': 'accusedParticulars',
  'particulars of properties': 'properties',
  'properties stolen/involved': 'properties',
  'contents of the f.i.r.': 'contents',
  'contents': 'contents',
  'brief facts': 'contents',

  // Extra FIR labels mapped
  'जिला': 'district',
  'पुलिस स्टेशन': 'policeStation',
  'थाना': 'policeStation',
  'वर्ष': 'year',
  'एफआईआर नं.': 'firNumber',
  'प्रथम सूचना रिपोर्ट सं.': 'firNumber',
  'अधिनियम और धाराएं': 'actsAndSections',
  'अपराध की घटना': 'occurrenceDetails',
  'शिकायतकर्ता / सूचनादाता': 'informant',
  'आरोपी का विवरण': 'accusedParticulars',
  'संपत्ति का विवरण': 'properties',
  'एफआईआर की सामग्री': 'contents',
  'જિલ્લો': 'district',
  'પોલીસ સ્ટેશન': 'policeStation',
  'વર્ષ': 'year',
  'કાયદા અને કલમો': 'actsAndSections',
  'ગુનાની ઘટના': 'occurrenceDetails',
  'ફરિયાદી / માહિતી આપનાર': 'informant',
  'આરોપીની વિગતો': 'accusedParticulars',
  'મિલકતની વિગતો': 'properties',
  'એફઆઈઆર ની વિગતો': 'contents',
  'जिल्हा': 'district',
  'पोलीस स्टेशन': 'policeStation',
  'कायदे व कलमे': 'actsAndSections',
  'गुन्ह्याची घटना': 'occurrenceDetails',
  'तक्रारदार / माहितीदार': 'informant',
  'आरोपीचा तपशील': 'accusedParticulars',
  'मालमत्तेचा तपशील': 'properties',
  'एफआयआर चा मजकूर': 'contents'
};

export interface ExtractedFieldInfo {
  value: string;
  startOffset: number;
  endOffset: number;
}

/** `parties` holds the people the form names and the numbers listed under each. */
export type RecognizedFields = Partial<Record<CanonicalFieldName, ExtractedFieldInfo>> & { parties?: Party[] };

export interface StructuredDocumentExtraction {
  recognizedFields: RecognizedFields;
  unrecognizedFields: Record<string, ExtractedFieldInfo>;
  narrativeText: string;
}

export function extractStructuredFields(rawText: string): StructuredDocumentExtraction {
  const recognizedFields: RecognizedFields = {};
  const unrecognizedFields: Record<string, ExtractedFieldInfo> = {};
  const narrativeLines: string[] = [];

  const lines = rawText.split('\n');
  let currentOffset = 0;

  for (const line of lines) {
    const lineLength = line.length + 1; // +1 for the newline
    
    // Check for statutory numbered layout like "1. District: Pune" or just "District: Pune"
    const match = line.match(/^(?:\d+\.\s*)?([^:]+?)\s*:\s*(.+)$/);
    if (match) {
      const leftSide = match[1]?.trim() || '';
      const rightSide = match[2]?.trim() || '';
      const wordCount = leftSide.split(/\s+/).length;

      if (wordCount <= 8 && rightSide.length > 0) {
        const normalizedLabel = leftSide.toLowerCase();
        const mappedField = FIELD_LABEL_MAP[normalizedLabel];
        
        const valueStartOffset = currentOffset + line.indexOf(rightSide);
        const valueEndOffset = valueStartOffset + rightSide.length;
        
        const fieldInfo: ExtractedFieldInfo = {
          value: rightSide,
          startOffset: valueStartOffset,
          endOffset: valueEndOffset
        };

        if (mappedField) {
          recognizedFields[mappedField] = fieldInfo;
          currentOffset += lineLength;
          narrativeLines.push(line);
          continue;
        } else {
          if (line.includes(' : ') || wordCount <= 4) {
            unrecognizedFields[leftSide] = fieldInfo;
            if (line.includes(' : ')) {
              currentOffset += lineLength;
          narrativeLines.push(line);
          continue;
            }
          }
        }
      }
    }
    
    narrativeLines.push(line);
    currentOffset += lineLength;
  }

  const parties = extractParties(rawText);
  if (parties.length > 0) recognizedFields.parties = parties;

  if (Object.keys(recognizedFields).length === 0 && Object.keys(unrecognizedFields).length === 0) {
    return {
      recognizedFields: {},
      unrecognizedFields: {},
      narrativeText: rawText.trim()
    };
  }

  return {
    recognizedFields,
    unrecognizedFields,
    narrativeText: narrativeLines.join('\n').trim()
  };
}