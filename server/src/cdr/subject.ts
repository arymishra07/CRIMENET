/**
 * A call record carries one subscriber's handset, SIM, cell and roaming circle: the subject of
 * the operator's record, who is the called party on an incoming call. Analyses about where a
 * number was or what it used must therefore match the subject, never simply the caller.
 *
 * Needs `call_record cr` joined to `phone caller` and `phone callee`. A row that names no
 * subject and no direction is attributed to nobody.
 */
export const SUBJECT_JOINS = `
  JOIN phone caller ON caller.id = cr."callerPhoneId"
  JOIN phone callee ON callee.id = cr."calleePhoneId"`;

/** Text messages stand in the same table as calls. They count as records, and are told apart by this. */
export const SMS_COUNT = `COUNT(*) FILTER (WHERE "callType" IN ('SMS_MO', 'SMS_MT'))::int`;

/** The file and the row a record was read from, for a record table under the given name. */
export const sourceJoin = (record: string) => `LEFT JOIN evidence_file ${record}_file ON ${record}_file.id = ${record}."sourceEvidenceId"`;
export const sourceJson = (record: string) =>
  `jsonb_build_object('evidenceId', ${record}."sourceEvidenceId", 'fileName', ${record}_file."originalFileName", 'row', ${record}."sourceRow")`;

export const SUBJECT_NUMBER = `COALESCE(cr."targetMsisdn",
  CASE cr."direction" WHEN 'MO' THEN caller.number WHEN 'MT' THEN callee.number END)`;
