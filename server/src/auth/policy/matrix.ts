/**
 * RBAC Permission Matrix — resource x action x role.
 *
 * Key design rules (P04):
 * - AUDIT_LOGGER: audit read/verify only; NEVER case content.
 * - ADMIN: user/station/system management only; NO case content
 *   unless env.ADMIN_CASE_ACCESS === true (checked at runtime).
 * - INSPECTOR: assigned cases only (resolved by case-access.service.ts).
 * - SUPERVISOR: station-scoped; RESTRICTED cases need explicit assignment.
 * - STATION_HEAD: all of SUPERVISOR, and the posts of the station.
 * - ANALYST/FORENSIC_EXPERT: assignment-scoped. Both read; neither decides, corrects or contests.
 * - CYBER_SECURITY_HEAD, UPLOADER, PROSECUTOR: never case content. See case-access.service.ts.
 *
 * Whoever may approve still may not approve their own work: auth/own-work.ts.
 */
import type { PolicyMatrix, ResourceMatrix } from './types.js';

/** Those who run a station: the supervisor, and the station head above. */
const STATION_LEAD: ResourceMatrix = {
  case:             { read: { scope: 'station' }, create: { scope: 'station' }, update: { scope: 'station' }, startCheck: { scope: 'station' }, archive: { scope: 'station' }, assign: { scope: 'station' }, export: { scope: 'station' }, exportSensitive: { scope: 'station' } },
  evidence:         { read: { scope: 'station' }, add: { scope: 'station' }, upload: { scope: 'station' }, startCheck: { scope: 'station' }, download: { scope: 'station' }, downloadOriginal: { scope: 'station' }, verify: { scope: 'station' } },
  graph:            { read: { scope: 'station' }, proposeWrite: { scope: 'station' }, approveWrite: { scope: 'station' } },
  entityResolution: { read: { scope: 'station' }, decide: { scope: 'station' }, unmerge: { scope: 'station' } },
  face:             { search: { scope: 'station' }, decide: { scope: 'station' } },
  faceMatch:        { read: { scope: 'station' }, write: { scope: 'station' } },
  warrant:          { read: { scope: 'station' }, request: { scope: 'station' }, approve: { scope: 'station' }, revoke: { scope: 'station' } },
  user:             { invite: { scope: 'station' }, revoke: { scope: 'station' } },
  station:          { manage: { scope: 'station' } },
  memory:           { readOwn: { scope: 'station' }, eraseOwn: { scope: 'station' } },
  cdr:              { read: { scope: 'station' }, write: { scope: 'station' } },
  money:            { read: { scope: 'station' } },
  offence:          { read: { scope: 'all' } },
  // viewSensitive: SUPERVISOR approves unmasking (P04 design 1, P22-C)
  person:           { read: { scope: 'station' }, viewSensitive: { scope: 'station' } },
  map:              { read: { scope: 'station' } },
  graphWrite:       { write: { scope: 'station' } },
  caseExport:       { write: { scope: 'station' } },
  auditLog:         { read: { scope: 'station' } },
  crossCaseSearch:  { read: { scope: 'station' } },
  policeStation:    { read: { scope: 'all' }, manage: { scope: 'station' } },
  // X1 Need-to-Know
  accessRequest:    { read: { scope: 'station' }, write: { scope: 'station' } },
  accessGrant:      { read: { scope: 'station' }, write: { scope: 'station' } },
  inquiry:          { write: { scope: 'station' } },
  // One of the two approvals of a court erasure; the case is checked in the service.
  erasure:          { approve: { scope: 'station' } },
  outsideChange:    { read: { scope: 'station' } },
  packageRelease:   { read: { scope: 'station' }, write: { scope: 'station' } },
};

export const POLICY_MATRIX: PolicyMatrix = {
  INSPECTOR: {
    case:             { read: { scope: 'assignment' }, create: { scope: 'station' }, update: { scope: 'assignment' }, startCheck: { scope: 'assignment' } },
    // downloadOriginal: the untouched file with every name in it. No other grant stands in for it, not even read.
    evidence:         { read: { scope: 'assignment' }, add: { scope: 'assignment' }, upload: { scope: 'assignment' }, startCheck: { scope: 'assignment' }, download: { scope: 'assignment' }, downloadOriginal: { scope: 'assignment' } },
    graph:            { read: { scope: 'assignment' }, proposeWrite: { scope: 'assignment' } },
    entityResolution: { read: { scope: 'assignment' }, decide: { scope: 'assignment' } },
    face:             { search: { scope: 'station' },  decide: { scope: 'assignment' } },
    faceMatch:        { read: { scope: 'station' }, write: { scope: 'station' } },
    warrant:          { read: { scope: 'assignment' }, request: { scope: 'assignment' } },
    memory:           { readOwn: { scope: 'assignment' }, eraseOwn: { scope: 'assignment' } },
    // CDR analytics + tower-master import, money-trail tracer (P13 / P22-A)
    cdr:              { read: { scope: 'assignment' }, write: { scope: 'assignment' } },
    money:            { read: { scope: 'assignment' } },
    // Offence catalogue picker (reference data, P22-D)
    offence:          { read: { scope: 'all' } },
    // Station list (needed to create cases / pick a station); no write
    policeStation:    { read: { scope: 'all' } },
    // Legacy resource aliases
    // viewSensitive: investigating officer's recorded order (P22-C), assignment-scoped
    person:           { read: { scope: 'assignment' }, viewSensitive: { scope: 'assignment' } },
    map:              { read: { scope: 'station' } },
    graphWrite:       { write: { scope: 'assignment' } },
    caseExport:       { write: { scope: 'assignment' } },
    // Cross-case search — INSPECTORs are the primary users of this feature
    crossCaseSearch:  { read: { scope: 'assignment' } },
    // X1 Need-to-Know
    accessRequest:    { read: { scope: 'assignment' }, write: { scope: 'assignment' } },
    accessGrant:      { read: { scope: 'assignment' } },
    inquiry:          { write: { scope: 'assignment' } },
  },

  SUPERVISOR: STATION_LEAD,

  // ANALYST: analytics on granted cases (P04 design 1). May have a check run, never decides on what it finds.
  ANALYST: {
    case:    { read: { scope: 'assignment' }, startCheck: { scope: 'assignment' } },
    graph:   { read: { scope: 'assignment' } },
    map:     { read: { scope: 'assignment' } },
    person:  { read: { scope: 'assignment' } },
    evidence:{ read: { scope: 'assignment' }, startCheck: { scope: 'assignment' } },
    cdr:     { read: { scope: 'assignment' } },
    money:   { read: { scope: 'assignment' } },
    offence: { read: { scope: 'all' } },
    policeStation: { read: { scope: 'all' } },
  },

  FORENSIC_EXPERT: {
    case:     { read: { scope: 'assignment' } },
    evidence: { read: { scope: 'assignment' }, add: { scope: 'assignment' }, download: { scope: 'assignment' }, downloadOriginal: { scope: 'assignment' }, verify: { scope: 'assignment' } },
    graph:    { read: { scope: 'assignment' } },
    person:   { read: { scope: 'assignment' } },
    expertOpinion: { write: { scope: 'assignment' } },
    offence:  { read: { scope: 'all' } },
    policeStation: { read: { scope: 'all' } },
  },

  // ADMIN: users / stations / config only. Case content only through
  // ADMIN_CASE_ACCESS=true, enforced in case-access.service.ts — never here.
  ADMIN: {
    user:          { invite: { scope: 'all' }, revoke: { scope: 'all' }, changeRole: { scope: 'all' } },
    station:       { manage: { scope: 'all' } },
    system:        { config: { scope: 'all' } },
    audit:         { read: { scope: 'all' }, verify: { scope: 'all' } },
    auditLog:      { read: { scope: 'all' } },
    userManagement:{ read: { scope: 'all' }, write: { scope: 'all' } },
    policeStation: { read: { scope: 'all' }, write: { scope: 'all' }, manage: { scope: 'all' } },
    offence:       { read: { scope: 'all' } },
    erasure:       { approve: { scope: 'all' } },
    outsideChange: { read: { scope: 'all' } },
  },

  // AUDIT_LOGGER: audit log, security alerts, and tripwire management ONLY.
  // Never case content — not even read.
  AUDIT_LOGGER: {
    audit:    { read: { scope: 'all' }, verify: { scope: 'all' } },
    auditLog: { read: { scope: 'all' } },
    tripwire: { read: { scope: 'all' }, write: { scope: 'all' }, manage: { scope: 'all' } },
    insider:  { manage: { scope: 'all' } },
    outsideChange: { read: { scope: 'all' } },
  },

  // STATION_HEAD: a supervisor who also fills the posts of the station and lifts its emergency blocks.
  STATION_HEAD: {
    ...STATION_LEAD,
    appointment:    { read: { scope: 'station' }, write: { scope: 'station' } },
    signInSecurity: { read: { scope: 'station' }, liftBlock: { scope: 'station' } },
  },

  // CYBER_SECURITY_HEAD: who can sign in at the station, and what was done outside the application.
  // Never a case, a name in one, or a role.
  CYBER_SECURITY_HEAD: {
    signInSecurity: { read: { scope: 'station' }, manage: { scope: 'station' }, block: { scope: 'station' } },
    stationLog:     { read: { scope: 'station' } },
    outsideChange:  { read: { scope: 'station' } },
  },

  // UPLOADER: hands files in. Reads nothing back but the receipts.
  UPLOADER: {
    evidence:      { add: { scope: 'assignment' } },
    uploadReceipt: { read: { scope: 'assignment' } },
  },

  // PROSECUTOR: only what was released to them by name.
  PROSECUTOR: {
    releasedPackage: { read: { scope: 'assignment' } },
  },
};
