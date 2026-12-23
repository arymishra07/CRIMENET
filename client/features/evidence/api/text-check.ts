/** Two readings of a PDF page: the text the file holds, and what its picture shows. Mirrors the server's evidence/text-check.ts. */
export type FirFieldName =
  | 'firNumber' | 'year' | 'district' | 'policeStation' | 'otherStation' | 'registeredAt' | 'receivedAt' | 'occurredFrom' | 'occurredTo'
  | 'diaryEntry' | 'actsAndSections' | 'informant' | 'informantRelative' | 'informantPhone' | 'accusedParticulars';

type Status = 'same' | 'different' | 'file_only' | 'picture_only' | 'not_compared';

export interface CheckedValue {
  kind: string;
  field?: FirFieldName;
  label?: string;
  status: Status;
  file: string | null;
  picture: string | null;
  unclear?: true;
  page: number;
}

export interface DraftField {
  name: FirFieldName;
  status: Status;
  /** Null when the two readings differ or the picture is not clear. */
  value: string | null;
  file: string | null;
  picture: string | null;
  page: number;
  localTime?: string;
  uncertain?: true;
  unclear?: true;
}

export interface FirDraft {
  fields: DraftField[];
  missing: string[];
  /** Pages nobody could read: what is missing may stand there. Absent on reports read before this was kept. */
  unread?: number[];
  narrative: string | null;
}

export interface TextCheck {
  /** `turned`: by how many degrees the picture of the page had to be turned to be read. */
  pages: { page: number; notCompared: 'time' | 'failed' | 'no_reader' | 'no_text' | 'not_read' | 'unreadable' | null; turned?: number }[];
  same: number;
  different: CheckedValue[];
  oneOnly: CheckedValue[];
  notListed: number;
  fir: FirDraft | null;
}

export const FIELD_NAMES: Record<string, string> = {
  firNumber: 'FIR number',
  year: 'Year',
  district: 'District',
  policeStation: 'Police station',
  otherStation: 'Station of the place, if another',
  registeredAt: 'FIR registered',
  receivedAt: 'Information received at the station',
  occurredFrom: 'Offence occurred, from',
  occurredTo: 'Offence occurred, to',
  diaryEntry: 'General diary entry',
  actsAndSections: 'Acts and sections',
  informant: 'Complainant',
  informantRelative: 'Father, husband or guardian of the complainant',
  informantPhone: 'Phone of the complainant',
  accusedParticulars: 'Accused named',
  narrative: 'Account of the complainant',
};

/** Why a value from the report needs a second look, in one sentence. Null when both readings agree. */
export function readingNote(field: Pick<DraftField, 'status' | 'file' | 'picture' | 'uncertain' | 'unclear'>): string | null {
  if (field.status === 'different') return `The file's text says "${field.file}", but the page shows "${field.picture}".`;
  if (field.unclear && field.file === null) return `Read from the picture of the page only, and it is not clear there. It may say "${field.picture}".`;
  if (field.unclear) return `The file's text says "${field.file}". The page is not clear there and may say "${field.picture}".`;
  if (field.uncertain) return 'The report itself is not certain about this, or it cannot be a date.';
  if (field.status === 'file_only') return "Read in the file's text only.";
  if (field.status === 'picture_only') return 'Read from the picture of the page only.';
  if (field.status === 'not_compared') return 'Not compared with the picture of the page.';
  return null;
}
