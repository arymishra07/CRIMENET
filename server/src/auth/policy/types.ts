/**
 * RBAC policy - types for the action-aware permission matrix.
 */

// Roles
export const Role = {
  INSPECTOR:       'INSPECTOR',
  SUPERVISOR:      'SUPERVISOR',
  ANALYST:         'ANALYST',
  FORENSIC_EXPERT: 'FORENSIC_EXPERT',
  ADMIN:           'ADMIN',
  AUDIT_LOGGER:    'AUDIT_LOGGER',
  STATION_HEAD:        'STATION_HEAD',
  CYBER_SECURITY_HEAD: 'CYBER_SECURITY_HEAD',
  UPLOADER:            'UPLOADER',
  PROSECUTOR:          'PROSECUTOR',
} as const;
export type Role = (typeof Role)[keyof typeof Role];

/** They answer for a station: the supervisor, and the station head above. */
export const STATION_LEADS: Role[] = [Role.SUPERVISOR, Role.STATION_HEAD];
export const leadsStation = (role: Role | null | undefined): boolean => role != null && STATION_LEADS.includes(role);

/** The only ones a case can be opened to. Any other role, also one added later, is refused. */
export const CASE_ROLES: Role[] = [...STATION_LEADS, Role.INSPECTOR, Role.ANALYST, Role.FORENSIC_EXPERT];

// Resources
export type Resource =
  | 'case'
  | 'evidence'
  | 'graph'
  | 'entityResolution'
  | 'face'
  | 'warrant'
  | 'audit'
  | 'user'
  | 'station'
  | 'memory'
  | 'system'
  | 'person'
  | 'map'
  | 'faceMatch'
  | 'graphWrite'
  | 'caseExport'
  | 'auditLog'
  | 'userManagement'
  | 'policeStation'
  | 'cdr'
  | 'crossCaseSearch'
  | 'money'    // money-trail tracer (P22-A)
  | 'offence'  // offence catalogue (P22-D)
  | 'accessRequest'  // X1 access request management
  | 'accessGrant'    // X1 grant management
  | 'inquiry'        // X1 preliminary inquiry
  | 'tripwire'       // X2 synthetic decoy records
  | 'dlpBudget'      // X2 download budget self-service
  | 'device'         // X2 registered device management
  | 'insider'        // X3 Insider threat program
  | 'erasure'        // court-ordered erasure: two approvers
  | 'outsideChange'   // the report "changed outside the application"
  | 'signInSecurity'  // authenticators, sessions and emergency blocks of a station
  | 'stationLog'      // the audit log of a station, without anything about a case
  | 'appointment'     // who holds which post at a station
  | 'uploadReceipt'   // what an account handed in itself
  | 'expertOpinion'   // a written opinion on one file; decides nothing
  | 'packageRelease'  // giving an approved package to a public prosecutor
  | 'releasedPackage'; // opening a package released to oneself

// Actions
export type Action =
  | 'read'   | 'write'
  | 'create' | 'update'
  | 'archive'| 'assign'
  | 'export' | 'exportSensitive'
  // add: hand in a file and nothing more. upload: also everything else that is written about files.
  | 'add'
  // startCheck: have a check run. What it finds is decided on under update.
  | 'startCheck'
  | 'block' | 'liftBlock'
  | 'upload' | 'download' | 'downloadOriginal' | 'verify'
  | 'proposeWrite' | 'approveWrite'
  | 'decide' | 'unmerge'
  | 'search'
  | 'request' | 'approve' | 'revoke'
  | 'invite' | 'changeRole'
  | 'readOwn'| 'eraseOwn'
  | 'config' | 'manage'
  | 'viewSensitive';

// Scope
export type Scope = 'all' | 'station' | 'assignment';

// Grant entry
export type Grant = { scope: Scope };

// Matrix types
export type ResourceMatrix = Partial<Record<Resource, Partial<Record<Action, Grant>>>>;
export type PolicyMatrix    = Record<Role, ResourceMatrix>;
