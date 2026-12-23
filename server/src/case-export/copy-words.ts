/** Why something is not in a package, and what a redacted copy does not carry. Written into the manifest and shown on screen. */

/** Raised when a copy would come out differently from the same file. */
export const REDACTION_VERSION = '2';

export const LEFT_OUT = {
  PICTURE: 'A picture. What it shows cannot be searched for protected names, so it stays out.',
  RECORDING: 'A recording. What is said or shown in it cannot be redacted, so it stays out.',
  OLD_FORMAT: 'An old or unknown kind of file that this server cannot take apart, so it stays out.',
  NOT_READ: 'The file has not been read completely, so nobody can say what a copy of it would hold.',
  TOO_LARGE: 'The file is too large to be copied with redaction.',
  UNREADABLE: 'Its text could not be read without doubt, so a protected name could be missed.',
  EMBEDDED_DATA: 'It holds another file or a long block of code whose content cannot be read as text.',
  NO_CERTAIN_TEXT: 'No page of it has text that could be read without doubt.',
  STILL_NAMED: 'After redaction a protected name or number can still be made out in it.',
  MAYBE_NAMED: 'It holds a word that may be another spelling of a protected name. If it is, add that spelling to the names of the person.',
  NAME_NOT_ON_RECORD: 'A protected person of this case has no name on record, so nobody can tell whether the file names them. Add the name first.',
} as const;
export type LeftOutCode = keyof typeof LEFT_OUT;

export const PAGE_LEFT_OUT = {
  NO_TEXT: 'It has no text of its own. What can be seen on it cannot be searched.',
  FROM_PICTURE: 'Its words come from a picture and may be misread.',
  NOT_COMPARED: 'Its text was not compared with what the page shows.',
  DIFFERS: 'Its text and what the page shows do not agree everywhere.',
  UNREADABLE: 'Some of its letters could not be read.',
  STILL_NAMED: 'After redaction a protected name or number can still be made out on it.',
  MAYBE_NAMED: 'It holds a word that may be another spelling of a protected name.',
} as const;
export type PageLeftOut = keyof typeof PAGE_LEFT_OUT;

export const NOT_CARRIED = {
  PDF: ['pictures and drawings', 'layout', 'attached files', 'comments', 'form actions', 'document properties', 'signatures'],
  WORD: ['pictures', 'layout', 'headers and footers', 'comments and tracked changes', 'embedded files', 'document properties'],
  SHEET: ['formulas (their results are kept)', 'colours and layout', 'comments', 'pictures and charts', 'embedded files', 'document properties'],
  TEXT: [],
} as const;
