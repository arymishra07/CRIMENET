# CrimeNet Authorization (v2)

This document outlines the action-aware RBAC and case access policy enforced throughout the CrimeNet application.

## Roles and Privileges

The `POLICY_MATRIX` (see `src/auth/policy/matrix.ts`) defines system-wide privileges based on the user's role:

- **INSPECTOR**: Reads and works on the cases they are assigned to. Never the second officer on an own decision, correction or contest.
- **SUPERVISOR** (the officer directly below the station head): Reads and works on every case of the own station except RESTRICTED ones, and approves. Never what they asked for, handed in or decided themselves.
- **STATION_HEAD** (SHO): All of SUPERVISOR, so the second officer when the supervisor did the work. Also fills the posts of the station and lifts its emergency blocks.
- **ANALYST**: Reads assigned cases and starts checks. Decides, corrects and contests nothing, and has no copies.
- **FORENSIC_EXPERT**: Reads assigned cases, checks and downloads originals, uploads reports and writes opinions. Decides nothing.
- **UPLOADER**: Hands files in to the cases they are assigned to and sees the receipts. Opens nothing, own files included.
- **PROSECUTOR**: Opens the approved packages released to them by name, until a stated time. Nothing else.
- **CYBER_SECURITY_HEAD**: Sign-in security, log and outside changes of the own station. Never a case, a name in one, or a role.
- **ADMIN**: Users, stations and settings. No case content, unless `ADMIN_CASE_ACCESS=true` is set.
- **AUDIT_LOGGER**: Audit log, security alerts and decoys. No case content.

**Nobody decides on their own work.** Every approval asks `server/src/auth/own-work.ts`, and looks at the designation of the approver again when the decision is written. A station where nobody else may approve gets no exception: the approval waits, and `GET /api/cases/:caseId/approvers` names who could give it.

## Case Classifications

Cases can be classified as:
- `ROUTINE`: Normal access rules apply.
- `SENSITIVE`: Normal access rules apply, but typically involves elevated auditing.
- `RESTRICTED`: Supervisors and station heads lose default station-wide access. Requires an explicit `CaseAssignment` for *everyone*.

## Access Resolution (`requireCaseAccess`)

Every route that touches case data or evidence must use `requirePermission(resource, action, { caseResolver })`.

The resolver extracts the `caseId` from the route target, and `requireCaseAccess` verifies:
1. **Outside the cases**: `AUDIT_LOGGER`, `CYBER_SECURITY_HEAD` and `PROSECUTOR` are blocked, and `UPLOADER` for everything but handing a file in. `ADMIN` is blocked unless `ADMIN_CASE_ACCESS=true`.
2. **Assignments**: Checks `CaseAssignment` for the user and case. If present, access is granted. An `UPLOAD_ONLY` assignment is passed over, except for handing a file in.
3. **Station**: If no assignment exists, a `SUPERVISOR` or `STATION_HEAD` is let in when the case belongs to their `policeStationId`. Denied if the case is `RESTRICTED`.
4. **Break Glass**: If all else fails, checks `BreakGlassGrant`. If valid, access is granted and a `BREAK_GLASS` audit event is logged.

## Route Protection

Instead of relying on the client's `req.body.caseId`, the middleware now resolves the case ID from the database using the target entity's ID (e.g., finding the `caseId` of a `Person` before allowing an update). This prevents ID spoofing and guarantees that case access rules are strictly applied to the resource being modified.