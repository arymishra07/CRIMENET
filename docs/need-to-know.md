# X1: Need-to-Know Engine

The Need-to-Know (NTK) Engine implements an originator-controlled, progressive-disclosure access control layer for all evidence and cross-case data in CrimeNet. It ensures that no inspector can see, view, or download evidence outside their assigned cases without an explicit grant that was approved through a policy-resolved approver chain.

## Core Concepts

### 1. Progressive Disclosure Ladder
Access is tiered into four progressive levels:
* **L0: Blind Hit**: Reveals only that data exists, the originating station, the offence category, and the registration year range. No PII (names, numbers, text) is ever leaked.
* **L1: Identity Metadata**: (Not fully modeled in this tier yet, currently jumps to L2)
* **L2: VIEW**: Allows previewing the evidence in the browser with watermarking.
* **L3: DOWNLOAD**: Allows downloading the raw evidence file.

### 2. Search Discipline
* Free-floating global search is disabled.
* Every cross-case search must reference an assigned case (`linkedCaseId`) as justification.
* A `PreliminaryInquiry` session is required, which is visible to the user's supervisor, expires in ≤ 7 days, and tracks a daily search budget.
* `POST /api/search/cross-scope` returns only L0 blind hits.

### 3. Approver Policy Engine
The `resolveApprovers` function determines who can approve an access request:
The rule is worked out for each file, from the case that holds it (not the case the requester linked).

* **Same station**: the `OWNER` and `CO_INVESTIGATORS` of the case that holds the file.
* **Across stations**: the supervisors and the station head of the station that holds the file.
* **Exclusions**: the requester is always excluded. With `EXCLUDE_REQUESTER_CHAIN=true`, every supervisor of the requester's station is excluded too, unless that would leave nobody able to decide the file (no finer reporting line is recorded).
* **Two approvers**: `RESTRICTED` cases, `DOWNLOAD` of `SENSITIVE` cases, and requesters with an open security alert need two different people, one of them a supervisor or station head. The first approval is recorded and opens nothing; if either approver says view only, the grant is view only. One denial denies.
* **Auto-approval** (`AUTO_APPROVE_SAME_DISTRICT_VIEW=true`): a routine-urgency request to view a `ROUTINE` file held by the requester's own station is granted at once and the case owner is notified. Never where two approvers are needed.

### 4. Time-Boxed Grants and Limits
* **Access Grants** are strictly time-boxed (e.g., 72 hours for VIEW, 24 hours for DOWNLOAD).
* Grants enforce usage limits (e.g., maximum 100 views, 5 downloads).
* Access is automatically revoked upon expiry or if manually revoked by a supervisor or case owner.

### 5. Urgency and SLAs
* Requests can be flagged as `URGENT`, which shortens the SLA (e.g., 10 minutes vs. 60 minutes for `ROUTINE`).
* Urgent requests trigger SSE and webhook notifications to the case owner, supervisor, and duty desk.
* SLA breaches trigger escalations.
* Break-glass (emergency access): opens only when the officer's own urgent request for evidence of that case is past its deadline and unanswered (`POST /api/access/break-glass`). It allows viewing only, not download, upload or changes, lasts 4 hours, writes an audit entry and a high-severity alert, and names a supervisor of the owning station.
* A supervisor of that station records a verdict (Legitimate, Questionable or Escalate) within 24 hours. The audit cell can read the records. A record with no verdict after 24 hours is flagged by an hourly job.
* Not built yet: a screen for the officer to invoke it, and push or webhook notices to the supervisor (they see it in the approvals inbox).

## Implementation Details

### Prisma Models
* `PreliminaryInquiry`: Scopes cross-case searches.
* `AccessRequest`: Bundles multiple files requested from an originating case, linked to the requester's assigned case.
* `AccessRequestItem`: Per-file decisions (VIEW or DOWNLOAD).
* `ApprovalStep`: Individual approver decisions (APPROVED, APPROVED_AS_VIEW, DENIED, INFO_REQUESTED) with MFA verification stamps.
* `AccessGrant`: The active, time-boxed permission slip.

### Enforcement
The `resolveEvidenceAccess` function in `server/src/access/access-grant.service.ts` is the single point of enforcement. It is called by all evidence endpoints before serving data. It verifies case assignment or checks for an active, valid `AccessGrant`.

The `buildEvidenceScope` function returns a Prisma `where` clause that limits queries (search, RAG, graph, face search) to evidence the user is authorized to see.
