# Audit of the code base

Full-read audit of every source file, in seven areas (A server core, B graph/RAG/NLP, C evidence and faces,
D imports, money, CDR and jobs, E client, F Python services and ledger, G routes, tests and config).

**These are findings at audit time, not the current state.** A, B, C, E, F and G were written on 15 December
against the branch before the current fixes; D on 16 December while fixes were in progress. Line numbers drift.
`PROGRESS.md` says what has been fixed since, with commit hashes; `TRACEABILITY.md` maps each requirement to
its state. "Not run" means found by reading, not by executing.


## Audit A — server core (app, env, auth, access, audit, DLP, insider, ops, middleware, utils)

Scope: 83 files, 7,308 lines, all read in full. Branch `fix/full-repair`. Read-only audit.
Evidence used: source, `server/prisma/schema/*.prisma`, installed packages in `server/node_modules` (better-auth 1.7.2, inngest 4.20.0, express 5.2.1 / router 2.2.0, zod 4.6.4, prisma 7.10.0), and the baseline logs (`server-tsc.log`: 2 errors; `server-test.log`: 242 pass / 5 fail).

Line refs are `file:line`. "Not run" means found by reading, not by executing.

### 1. File table

Paths are relative to `server/src/`.

| File | Lines | Purpose | Status | Defects (concrete) | Action |
|---|---|---|---|---|---|
| `app.ts` | 103 | Express bootstrap, middleware order, listen | partial | Cannot boot: imports `lib/auth.ts`, which imports a package that is not installed. L65-66 `serve({ signKey })`: option does not exist in inngest 4.20 (`signingKey` is a `new Inngest()` client option), hidden by `@ts-ignore`, so `env.INNGEST_SIGNING_KEY` is never used. L49 global rate limit (300 req / 15 min / IP) sits before `/api/inngest` (L66) and all API routes: Inngest step callbacks and a Next.js proxy share one bucket. L62 1 MB JSON limit applies to Inngest step payloads. L1-2 `telemetrySdk.start()` runs after all hoisted imports, so HTTP/Express instrumentation patches nothing. L77/L81 relay + `listen()` run at import (tests importing `app` open a port). No `unhandledRejection` handler. | fix |
| `env.ts` | 267 | Zod env validation | partial | L46, L54, L227, L231, L233: `.email()/.url()/.min(16)` + `.optional()` reject `""`; `.env.example` ships `BOOTSTRAP_ADMIN_EMAIL=`, `OIDC_ISSUER=`, `WATERMARK_HMAC_SECRET=`, `COI_PEPPER=`, `JML_WEBHOOK_SECRET=` empty, so a copied example file makes startup `process.exit(1)` (L263). L135 `GATEWAY_SECRET_TOKEN` is required but only dead code reads it. L60-61 Google keys required even though `AUTH_PROVIDERS` (L40) is never read. Never read anywhere: `AUTH_PROVIDERS`, `INNGEST_DEV`, `INNGEST_EVENT_KEY`, `AGENT_FREE_CYPHER`, `RAG_PIPELINE_MODE`, `FACE_MODEL_LICENSE_ACK`, `FACE_RESTORE`, `S3_PUBLIC_URL`. L20-27 `_FILE` secrets go into `rawEnv` only, not `process.env` (Inngest SDK, Prisma CLI never see them). L1 logger is imported before `dotenv.config()` (L16), so `logger.ts` reads `NODE_ENV` before `.env` is loaded. L30 `stringbool` is case-sensitive (`TRUE` fails). L146 default Neo4j password `password`. `BETTER_AUTH_COOKIE_PREFIX` missing from `.env.example` (failing test `test/env.test.ts`). | fix |
| `outbox-relay.ts` | 50 | Polls `OutboxEvent`, forwards to Inngest | partial | L6 `setInterval` with no overlap guard and L9-16 no row lock: slow batch or 2 instances send the same event twice; L22-25 no event `id` for dedupe. 5 of 7 topics written have no Inngest listener (`access.urgent.notification`, `access.sla.escalation`, `ledger.anchor.retry`, `person.merged`, `person.unmerged`): marked `SENT` and dropped. L32/L47 `logger.error({ error })`: pino serialises only `err`, so the error prints as `{}`. Interval never cleared on shutdown. | fix |
| `access/access-grant.service.ts` | 173 | Evidence access check, scope builder, revoke | partial | L151-173 `revokeGrant` has no authorisation check; route `DELETE /api/access-requests/grants/:id` needs only `accessRequest:write`, which INSPECTOR has, so any inspector can revoke any grant by id. L70-82 limit check then increment is not atomic. L22 `break-glass` result type never produced. L13 unused `env`. | fix |
| `access/access-request.service.ts` | 285 | Access request lifecycle | partial | L97-127 auto-approve sets item `APPROVED` but creates no `AccessGrant`, leaves request `PENDING`, no audit: auto-approved items give no access. L157-160 `requireTwoApprovers` from the policy is never enforced: one approval creates the grant (L198). L142-145 no check of current item status: a decided item can be decided again; second approval hits `AccessGrant.requestItemId @unique` (P2002). L35-41 assignment check ignores `expiresAt`. L211-222 hash includes `Date.now()` (not reproducible) with a fixed `idempotencyKey`; `void anchorOnLedger` can reject unhandled on a ledger 409. L172, L260 `as any` on status. Comment "idempotent" (L32) is false. | fix |
| `access/access.schemas.ts` | 49 | Zod bodies for access routes | partial | L22 `supervisorId: z.string().cuid()`: Better Auth user ids are 32-char random alphanumerics (`@better-auth/core/dist/utils/id.mjs`), not cuids, so a real supervisor id is rejected in most cases. | fix |
| `access/access.test.ts` | 377 | Unit tests (all mocked) | working | Imports `vitest`, which is not in `package.json` (present only as a transitive optional peer; runs under `bun test` by remap). Does not cover two-approver, auto-approve or re-decide. | keep |
| `access/approver-policy.service.ts` | 165 | Who may approve | partial | L96-105 same-station approvers come from the requester's own `linkedCaseId` (his co-investigators), not from the case that owns the evidence. L84-87 + L151-165 "reporting chain" = every SUPERVISOR at the requester's station; with same-station or restricted requests the approver set can be empty with no ADMIN fallback (request can never be decided). L151 `depth` unused. | fix |
| `access/blind-hit.service.ts` | 98 | L0 blind hit builder | working | N+1 query per id (L82). L73 needless `as any`. | keep |
| `access/preliminary-inquiry.service.ts` | 86 | Inquiry + search budget | partial | L21-32 always creates a new inquiry (comment says "create or return"): a new inquiry gives a fresh budget, so the budget is bypassed. L62-75 caller-supplied `inquiryId` is not checked against `userId`: a user can spend another user's inquiry. "Daily" budget never resets (per-inquiry lifetime counter). L71-79 increments before the expiry check. | fix |
| `access/urgency.service.ts` | 115 | Urgent notifications, SLA check | partial | `checkSlaAndEscalate` (L84-115) is called from nowhere (comment says Inngest cron). If wired: L96-98 uses an `INFO_REQUESTED` approval step as "second notice sent" marker, which it never writes, so it would re-notify every run. Notifications go to an outbox topic with no listener. Break-glass path in the header is not implemented. | fix |
| `agent/tools/graph-tools.ts` | 413 | Typed Cypher tools for the NL agent | broken | `LIMIT $limit` with a JS number (L131/142, 196, 245, 265, 285, 317, 340, 409): neo4j-driver sends JS numbers as floats and `graph/neo4j.client.ts` does no `neo4j.int()` conversion (none in the repo); Neo4j rejects `LIMIT 50.0`. `findPerson` swallows the error and returns `[]` (L147-150). Not run. L137-146 `findPerson` is not case-scoped (dead scoped query L126-132): returns persons from all cases. L161-170 `getProfile` returns any person by id. L190-191 only `r[0].caseId` is checked: hops 2-3 leave the case. L187-188, 236-237, 332-333 `r.occurredAt >= datetime($from)`: writers store `occurredAt` as an ISO string, and in L190 `r` is a list. `ASSOCIATED_WITH`/`OWNS` edges carry no `caseId` (writers), so L261, 281, 371, 406 filter them all out. L302-320 `moneyFlow` builds a query then runs `safeCypher`, ignoring `direction` and `minAmount`. L361-366 / L394-401 expect `payload.communities` / `payload.nodes`, but snapshots store a bare array: `centralityTop` returns `[]` whenever a snapshot exists. | rewrite |
| `agent/tools/propose-link.tool.ts` | 112 | Validates link proposals | working | L104-108 asset membership in the case is not checked (admitted in comment). | keep |
| `audit/audit-stats.service.ts` | 58 | Audit dashboard numbers | partial | L35-39 "chainIntegrity" is fabricated: `verifiedThroughSeq` = last seq with no verification, `lastVerificationTime` = now, `lastExternalCheckpoint` = now minus 1 h. L55-56 `topAccessedCases`, `topActors` hard-coded `[]`. | fix |
| `audit/audit.service.ts` | 131 | Audit writer | partial | L56-70 `recordRead` sends Inngest event `audit/log.read`; no function listens for it (`inngest/index.ts`), so every READ / SEARCH / GRAPH_QUERY / NL_QUERY / RAG_QUERY / FACE_MATCH_QUERY audit is lost, and the call throws when Inngest is down. L31-49 never sets `prevHash` / `entryHash` (schema default `""`), and there is no DB trigger, so the hash chain checked by `inngest/audit-verify.ts` and `routes/audit.routes.ts` is invalid from row 1. L74-84 `logAuditAction(input: any)`: forces `outcome: 'SUCCESS'` (even for `PERMISSION_DENIED`, L79) and `actorType: 'USER'`, drops `ipAddress`, `caseId`; `any` hides enum values that do not exist (`FACE_MATCH_SEARCH`, `DELETE`, `SYSTEM_CONFIG_CHANGE` in callers) which then throw at runtime (fail-closed, L52). L26 `sessionId` always null. | fix |
| `auth/case-access.service.test.ts` | 101 | Unit tests | working | None. | keep |
| `auth/case-access.service.ts` | 177 | Case-level authorisation | partial | L68 fail-open: a SUPERVISOR with no `policeStationId` gets every non-restricted case of every station; `buildCaseScope` L151 fails closed for the same input. L98 `void logAuditAction` (unhandled rejection; break-glass use can go unaudited). `_action` unused: `CaseAssignmentRole.VIEWER` is treated the same as OWNER. | fix |
| `auth/invite-only.hook.ts` | 152 | Better Auth invite gate + session sync | partial | L78-81 invite is consumed (global client) before Better Auth creates the user; if the create fails, the invite stays `ACTIVE` with no user and the next attempt gets "already active" (L69-70): permanent lock-out until re-invited. L134-137 every login overwrites `user.role` / `policeStationId` from `InvitedUser`, reverting changes made by `jml.service.ts`. L88-90 / L116-118 `__isMidCreation` path is unreachable (prisma adapter runs without transactions; user row exists). L140-149 deletes sessions directly: no LOGOUT audit, cookie cache keeps them valid up to 5 min. Throws `AppError`, not Better Auth `APIError`. | fix |
| `auth/policy/index.ts` | 52 | `hasPermission` | partial | L27-34 a `write` grant satisfies `approve`, `export`, `exportSensitive`, `config`, `changeRole`, `manage`, `revoke`, `assign`; L37-40 `read` satisfies `download` and `verify`. The matrix distinction (download only for SUPERVISOR / FORENSIC_EXPERT) is void. No reverse mapping, so routes asking for `write`/`read` fail when the matrix holds only `manage`. | fix |
| `auth/policy/matrix.ts` | 101 | Role x resource x action grants | partial | Routes ask for pairs no role holds, so they return 403 for everyone: `money:read` (`money.routes.ts:13,19,25`), `offence:read` (`offence.routes.ts:15`), `cdr:read` / `cdr:write` (`cdr.routes.ts:16,34`), `policeStation:read` / `:write` (`police-station.routes.ts:20-40`; matrix has only `manage`), `case:write` (`memory.routes.ts:13,18`), `warrant:read` (`warrant.routes.ts:15`), `person:viewSensitive` (`unmask.routes.ts:15`). L84-90 "temporary demo" grants give ADMIN read on case / evidence / graph / person and evidence upload, against the stated policy; 2 tests fail because of it. | fix |
| `auth/policy/types.ts` | 73 | Role / Resource / Action types | working | `dlpBudget`, `device` resources never used. | keep |
| `auth/rbac.middleware.ts` | 99 | `requirePermission`, `requireWarrant` | partial | L88-91 `requireWarrant` takes `caseId` from params / body / query: client picks which case's warrant is checked. Case check runs only if the route passes a `caseResolver`. | fix |
| `auth/rbac.policy.test.ts` | 72 | Matrix tests | broken | L31-35 and L63 fail against `matrix.ts:84-90` (2 of the 5 failing tests). | fix |
| `auth/rbac.policy.ts` | 11 | Re-export shim | working | None. | keep |
| `auth/station-scope.middleware.test.ts` | 36 | Tests for dead helper | working | Tests code no route uses. | delete |
| `auth/station-scope.middleware.ts` | 34 | `withStationScope` | dead | No production importer. | delete |
| `dlp/activity-counter.service.ts` | 165 | Volume / enumeration guards | dead | No importer at all: volume alerts never run. If wired: L129-145 raises a new alert + audit row on every call past the threshold (comment says once per window); `distinctEntities` never incremented. | delete |
| `dlp/dlp.test.ts` | 211 | DLP unit tests | working | Header claims viewer-token, budget-enforcement, network-fence and tripwire-alert tests; only pure helpers are tested. L184-198 "Network fence CIDR parsing" tests call `tripwireWhere`. | fix |
| `dlp/download-budget.service.ts` | 210 | Daily download budget + receipt | broken | L149-153 on day rollover sets `windowStart` to today but increments the old counters: counts never reset. After the first day the limit is hit, the user gets 1 download per day forever. L102-106 `alertRaised` never reset. L29 / L202 `bytesUsed: bigint` is returned through `res.json` (`dlp.routes.ts:85`): `JSON.stringify` throws on BigInt, so `GET /api/dlp/budget` is a 500 (not run). L116 says "step-up MFA to continue" but no such path exists. Check (L86) and record (L143) are not atomic. | fix |
| `dlp/network-fence.service.ts` | 135 | CIDR + device fence for RESTRICTED | partial | L78-94 needs `deviceId`, but `evidence.controller.ts:153,268` never passes one: with `RESTRICTED_REQUIRE_REGISTERED_DEVICE=true` every RESTRICTED access is denied. Device "proof" is a client-supplied string with no WebAuthn assertion (L104-118 registers any string; upsert returns another user's device id). L19-26 IPv4 only (`::1` gives NaN), `/0` computes a wrong mask. Header mentions `X-Client-Cert-DN`; not implemented. | fix |
| `dlp/tripwire-scope.ts` | 29 | `tripwireWhere()` filter | dead | Used only in tests; no query applies it, and nothing sets `isTripwire: true`. | delete |
| `dlp/tripwire.service.ts` | 174 | Tripwire records + hit alerts | working | L87, L96 `.catch(() => null)` hide alert/hit write failures. | keep |
| `dlp/viewer-token.service.ts` | 125 | Single-use viewer tokens | partial | L86-103 read then update ("atomically" in comment): two parallel requests can both use one token. `sessionId` is stored but not checked on consume. L28 IP hash uses a constant salt (trivially reversible for IPv4). L120 `pruneExpiredTokens` has no caller. | fix |
| `dlp/watermark.service.ts` | 156 | Visible / invisible watermark client | partial | L43 hard-coded fallback HMAC secret when `WATERMARK_HMAC_SECRET` is unset (also in production). L126-132 returns the original bytes on any failure, and does not read `X-Watermark-Applied: none`, which the Python service returns with 200 for every non-image (PDF, CSV, DOCX): the download is recorded with a `watermarkId` that was never embedded. L118 sends 32 hex chars; `document-analysis-service/watermark_ops.py` uses 16. L86, 120, 146 raw `fetch`, not `safeFetch`. | fix |
| `insider/coi.service.test.ts` | 54 | Tests | working | Patches the real prisma singleton. | keep |
| `insider/coi.service.ts` | 99 | Conflict-of-interest hashing | dead | No production importer: COI is never checked on assignment or grant. L18-23 falls back to unsalted SHA-256 with `console.warn`. | delete or wire |
| `insider/insider-case.service.test.ts` | 52 | Tests | working | None. | keep |
| `insider/insider-case.service.ts` | 78 | Insider cases / restrictions | dead | No production importer: `isRestricted` is enforced nowhere. L35-59 two-step approval is read-then-write (race), no role check. | delete or wire |
| `insider/jml.service.test.ts` | 47 | Tests | working | Does not cover signature or dormant job. | keep |
| `insider/jml.service.ts` | 144 | HR webhook handling, dormant accounts | broken | L24-27 returns `true` when `JML_WEBHOOK_SECRET` is unset (the default); `POST /api/insider/admin/personnel-events` has no other auth, so anyone can ban any user, revoke all his assignments and delete his devices. L29 string `===` compare. `insider.routes.ts:24` signs `JSON.stringify(req.body)`, not the raw body. L99-104 `newRole as Role` unvalidated; L83-86 / L100-103 changes are undone at next login by `invite-only.hook.ts:134-137`. L118-129 "dormant" = no `session` row created in N days; session rows are deleted on logout / max-2 pruning, so a user who logged out is banned by the nightly cron (`jobs/insider.jobs.ts:25`), ADMIN included. | rewrite |
| `insider/review-queue.service.test.ts` | 35 | Tests | working | Asserts only that a reviewer id is defined. | keep |
| `insider/review-queue.service.ts` | 61 | Random review sampling | partial | L19 samples `READ` audit rows, which are never stored (see `audit.service.ts`). L45-49 "outside the subject's chain" not implemented: any other supervisor. L25-27 loads the whole `randomReview` table. | fix |
| `insider/risk-engine.service.test.ts` | 27 | Tests | working | None. | keep |
| `insider/risk-engine.service.ts` | 78 | User risk score | partial | L30-37 self-described "dummy computation"; 9 of 11 `RiskFactors` never computed. L58-68 counts READ+DENIED rows that are never stored: always 0. L47 inserts a new row per user per 5-minute run (unbounded). | rewrite |
| `lib/auth.ts` | 158 | Better Auth config | broken | L24 / L69 `@better-auth/passkey` is not in `package.json`, `bun.lock` or `node_modules` (TS2307; runtime "Cannot find module"): the server cannot start. L65 `twoFactor` adds `user.twoFactorEnabled` (default `false`, applied on create by the adapter); the Prisma `User` model has no such column, so user creation fails with an unknown-argument error: no first sign-in can succeed (not run). Google-only users cannot enable TOTP anyway (`allowPasswordless` not set). L63 `admin()` default `adminRoles: ['admin']`; app roles are upper-case, so admin endpoints are unusable. L75 `discoveryUrl: env.OIDC_ISSUER` is the issuer, not `/.well-known/openid-configuration`; provider is registered with empty client id when OIDC is off. L35 `trustedOrigins` uses `CLIENT_URL`, CORS uses `CORS_ORIGINS`. L154 `secure: true` cookies on plain-HTTP localhost. L144 `SESSION_MAX_HOURS` is a sliding expiry, not a maximum. | fix |
| `lib/db.ts` | 30 | Prisma client singleton | working | L14 `rejectUnauthorized: false` when `DB_SSL=true`. L21 logs every query (with values) outside production. L21, L27 direct `process.env.NODE_ENV`. | keep |
| `lib/llm-harness.ts` | 124 | LLM wrapper | working | L26 override type drops `useStrongModel`, so `LLM_MODEL_STRONG` is unreachable through the harness. Circuit breaker state is recorded but not enforced here (one caller checks it). L12, L16 unused imports. | keep |
| `lib/session.ts` | 2 | Session type | working | None. | keep |
| `middleware/audit-context.middleware.ts` | 33 | Request id + AsyncLocalStorage | partial | L19-26 `sessionId` / `userId` are never filled by any code: `AuditLog.sessionId` is always null. | fix |
| `middleware/audit.middleware.ts` | 49 | `withAudit()` route wrapper | broken | For the 27 non-read uses (WRITE x11, CASE_CREATE, EVIDENCE_UPLOAD, ...) it only sets `req.auditEvent`, which only the error handler reads: success is never recorded. For the 31 read uses (READ x22, GRAPH_QUERY x5, RAG_QUERY x3, EXPORT) L31-39 logs `SUCCESS` before the handler runs, into the listener-less Inngest event, with `.catch(() => {})`. L35 `userId` is undefined when placed before `requireAuth`. Net: this middleware writes no durable row on success; a route leaves one only if its handler also calls `logAuditAction` with a non-read action. | rewrite |
| `middleware/error-handler.middleware.ts` | 83 | Global error handler | partial | L15 reads `req.headers['x-request-id']`; the id is set on the response (`audit-context.middleware.ts:17`), so `requestId` is `unknown`. L37, L39 audit failures swallowed. No `res.headersSent` guard. | fix |
| `middleware/mfa.middleware.ts` | 28 | Step-up MFA gate | broken | L16-17 uses `user.twoFactorEnabled` (column missing) and `session.twoFactorVerified` (does not exist anywhere in Better Auth 1.7.2). Today it always passes: no step-up on erasure, access decisions, export, invites, unmask. L21 uses `session.updatedAt`, which is the refresh time, not an MFA time. | rewrite |
| `middleware/perimeter.middleware.ts` | 57 | Rate limits, origin check | partial | L7-10 300 req / 15 min per IP for everything (see `app.ts`). `rateLimitSensitive`, `sensitiveLimiter`, `loginFailedLimiter` (L13-43) have no user: no login lock-out. In-memory only. L3 unused import. | fix |
| `middleware/require-auth.middleware.ts` | 48 | Session check | partial | L39-46 same `twoFactorVerified` problem: if 2FA ever worked, every 2FA user would get 403 `MFA_REQUIRED` on all routes; today `REQUIRE_MFA=true` enforces nothing. Does not fill the audit context. | fix |
| `middleware/session-idle.middleware.ts` | 18 | Idle timeout | dead | No importer; duplicate of `require-auth.middleware.ts:31-36`. | delete |
| `middleware/upload.middleware.ts` | 48 | Multer config | partial | L11-18 allows only pdf, jpeg, png, docx, doc, `text/csv`. `evidence/evidence-intake.service.ts:27-35` accepts xlsx, xls, txt and more; those uploads, and CSVs sent by Windows browsers as `application/vnd.ms-excel`, are rejected here first. 50 MB in memory per upload. | fix |
| `ops/erasure.service.ts` | 172 | Court-ordered erasure | broken | Unreachable: all three routes need `system:config` (ADMIN only, `erasure.routes.ts:12-25`) but `APPROVED_FULL` needs a SUPERVISOR approval too (L41-57), so L65 always throws. If reached: L108-118 sets one `storageKey` and one `sha256Hash` on all files of the case; `EvidenceFile.storageKey @unique` and `@@unique([caseId, sha256Hash])` fail for 2+ files, after S3, Neo4j and vectors were already deleted (L72-100), and `FAILED` (L165-170) cannot be retried. L94 deletes nodes by `n.caseId`; `caseId` lives on relationships. No `legalHold` check. Artifacts under `artifacts/<fileId>/` (OCR text), extracted entities, CDR rows, transactions are not erased. Requester may approve his own request. | rewrite |
| `ops/retention.job.ts` | 96 | Nightly retention cron | partial | L56-61 `ERASE` does `case.deleteMany` with no S3 / Neo4j / vector clean-up and no approval. L81-83 deletes audit rows (breaks any hash chain). No audit record of what it did. L6 unused import. Default is dry-run. | fix |
| `ops/telemetry.ts` | 119 | Prometheus + OTel | partial | L15-72: 11 of 12 metrics are written by no code (`queueDepth`, `llmCost`, `ledgerLag`, `auditChainVerificationStatus`, `mfaBypassAttempts`, ...): Grafana rules in `server/ops/grafana` read constants. L96 / L107 `req.path` fallback label is unbounded. L76-81 no exporter / resource. | fix |
| `security/key-management.client.ts` | 21 | "KMS" stub | dead | Only importer is the dead gateway middleware. L20 direct `process.env[key] || ''`. | delete |
| `security/pii-redaction.service.ts` | 25 | Name pseudonymiser | dead | No importer. L21-24 4 hex chars of unsalted SHA-256, described as differential privacy. | delete |
| `security/source-reliability.service.test.ts` | 44 | Tests | working | Tests dead code. | delete with service |
| `security/source-reliability.service.ts` | 55 | Edge confidence formula | dead | No production importer. | delete or wire |
| `security/zero-trust-gateway.middleware.ts` | 33 | Bearer token gate | dead | No importer. | delete |
| `sensitive/mask.middleware.ts` | 50 | Masks minors / protected victims in JSON | broken | L14-15 + L33 treats every object generically: `Object.entries(new Date())` is empty, so every `Date` in every API response becomes `{}`; Prisma `Decimal` becomes `{s,e,d}` (not run). L34 key list has `name`, `firstName`, `lastName`; the `Person` model uses `fullName`, `aliases`, `dateOfBirth`, `photoR2Key`: none are masked. L19 `sensitivity` is on `PersonCase`, the name is on the nested `person`, which is only masked if `isMinor`: adult sexual-offence victims are never masked. L27 compares a `PersonCase` id with person ids. | rewrite |
| `sensitive/sensitivity.service.ts` | 31 | Unmask log + audit | working | None. | keep |
| `sensitive/sensitivity.test.ts` | 30 | Mask test | working | Uses a `name` field the schema does not have; no Date case. | fix |
| `sensitive/unmask.controller.ts` | 55 | Unmask endpoint | broken | Unreachable: route needs `person:viewSensitive`, granted to no role. If reached: L26-33 no check that the caller has access to the `PersonCase`'s case (ids come from the body). L44-49 stores ids on `req.session`, which `requireAuth` replaces on every request, so the unmask lasts one response. | rewrite |
| `types/app-error.ts` | 71 | Error class | working | None. | keep |
| `types/app-response.ts` | 41 | Response helper | working | L38-40 `noContent` sends 200 with a body. | keep |
| `types/metaphone.d.ts` | 1 | Module typing | working | None. | keep |
| `utils/artifact.ts` | 41 | Store + anchor artifact | working | L33-38 a `null` ledger result (ledger down) is ignored without a retry record. | keep |
| `utils/async-handler.ts` | 29 | Async wrapper | working | None. | keep |
| `utils/fetch.ts` | 95 | Egress control `safeFetch` | partial | L58-68 classification comes from an `x-data-classification` header that no caller sets: every payload counts as ROUTINE and `EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS` blocks nothing. About 15 call sites use raw `fetch`. L9-20 "airgapped" allowlist includes `api.openai.com`, Pinecone and AWS. L90-92 "restricted" only logs. L70 `::1` never matches (URL hostname is `[::1]`). | fix |
| `utils/logger.ts` | 46 | pino logger | working | L4 `NODE_ENV` read before `.env` is loaded (see `env.ts`). | keep |
| `utils/route-registry.ts` | 78 | Lists Express routes (tests) | broken | L23 `layer.regexp` does not exist in router 2.2 (Express 5 uses `matchers`): mount prefixes are lost. L20-25 + L33-45 emits one row per handler in a route, each with only its own flag. Used by `test/route-registry.test.ts` only. | rewrite |
| `utils/service-headers.ts` | 8 | Internal key header | working | None. | keep |
| `utils/startup-check.ts` | 55 | Startup log | working | L54 `logger.error('…', e)` drops the error object; a failed dynamic import is unhandled. | keep |
| `validations/case.validation.ts` | 49 | Case bodies | working | No `classification` field. | keep |
| `validations/evidence.validation.ts` | 52 | Evidence upload body | dead | No importer. | delete |
| `validations/invited-user.validation.ts` | 27 | Invite body | working | None. | keep |
| `validations/pagination.validation.ts` | 12 | Pagination | working | None. | keep |
| `validations/police-station.validation.ts` | 24 | Station bodies | working | None. | keep |

Status counts: working 32, partial 29, broken 11, dead 11.

### 2. Cross-module mismatches

1. `lib/auth.ts:24` imports `@better-auth/passkey`; the package is in neither `server/package.json` nor `bun.lock`.
2. `lib/auth.ts:65` (`twoFactor`) vs `prisma/schema/auth.prisma` `User`: plugin field `twoFactorEnabled` (default `false`) has no column. `@better-auth/core/dist/db/adapter/factory.mjs:113-121` adds defaults on create.
3. `middleware/require-auth.middleware.ts:42`, `middleware/mfa.middleware.ts:17` vs Better Auth: `session.twoFactorVerified` is not a Better Auth field (no match in `better-auth/dist` or `@better-auth/core/dist`).
4. `auth/policy/matrix.ts` vs routes: 8 resource:action pairs requested by routes are granted to no role (list in the table row). Fresh install effect: nobody can create a police station through the API, and INSPECTOR / SUPERVISOR invites require a station id.
5. `audit/audit.service.ts:60` sends `audit/log.read`; `inngest/index.ts` registers no function for it.
6. `audit/audit.service.ts:31-49` vs `inngest/audit-verify.ts:19-51` and `routes/audit.routes.ts:110-138`: verifier expects `prevHash = 'GENESIS'` and a SHA-256 chain; the writer stores `null` / `""`.
7. `audit/audit.service.ts:74` (`input: any`) vs callers: `controllers/face-recognition.controller.ts:185` (`FACE_MATCH_SEARCH`), `memory/memory-erasure.service.ts:36` (`DELETE`), `routes/insider.routes.ts:63` (`SYSTEM_CONFIG_CHANGE as any`) are not in `enum AuditAction`; `ledger/warrant-verification.service.ts:35` passes `outcome: 'DENIED'`, stored as `SUCCESS`; `lib/auth.ts:122` and `controllers/invited-user.controller.ts` pass `ipAddress`, dropped.
8. `auth/invite-only.hook.ts:134-137` (InvitedUser is authoritative at every login) vs `insider/jml.service.ts:83-86,100-103` (writes `user.role` / `policeStationId` only).
9. `agent/tools/graph-tools.ts` vs `graph/writer/*.ts`: `occurredAt` stored as ISO string vs `datetime()` comparison; `ASSOCIATED_WITH` and `OWNS` have no `caseId`; nodes have no `caseId` (`ops/erasure.service.ts:94` matches on nodes).
10. `agent/tools/graph-tools.ts:361-366,394-401` vs `inngest/functions/compute-analytics.ts`: snapshot payload is `CentralityResult[]` / `CommunityMember[]`, tools read `payload.nodes` / `payload.communities`.
11. `middleware/upload.middleware.ts:11-18` vs `evidence/evidence-intake.service.ts:27-35`: different allowlists (xlsx, xls, txt missing in multer).
12. `ops/erasure.service.ts:41-57` vs `routes/erasure.routes.ts:12-25` vs `auth/policy/matrix.ts`: SUPERVISOR approval required, SUPERVISOR cannot reach the route.
13. `ops/erasure.service.ts:108-118` vs `prisma/schema/evidence.prisma` (`storageKey @unique`, `@@unique([caseId, sha256Hash])`).
14. `dlp/network-fence.service.ts:78-94` vs `controllers/evidence.controller.ts:153,268`: `deviceId` never passed.
15. `dlp/watermark.service.ts:126` vs `document-analysis-service/watermark_ops.py:63-103`: service answers 200 + `X-Watermark-Applied: none` for non-images; server treats it as watermarked. `evidence.controller.ts` then sends PNG bytes with the original MIME type for images.
16. `app.ts` vs `server/Dockerfile:7,17-18` and `package.json` (`"module": "index.ts"`): Docker builds `./src/index.ts`, which does not exist (entry is `src/app.ts`; `bun run build` emits `dist/app.js`).
17. `app.ts:66` / `env.ts:166-169` vs `inngest/client.ts`: client is `new Inngest({ id })`; none of the validated Inngest env values reach the SDK (it reads `process.env` itself).
18. `env.ts` vs `.env.example`: 5 optional keys shipped empty fail validation; `BETTER_AUTH_COOKIE_PREFIX` missing; root example has `DIRECT_URL`, `HF_TOKEN`, `LEDGER_DATABASE_URL`, `TSA_URL` that `env.ts` does not define.
19. `access/access.schemas.ts:22` (cuid) vs Better Auth generated user ids.
20. `outbox-relay.ts` vs `inngest/index.ts`: 5 outbox topics without a listener.
21. `sensitive/mask.middleware.ts:34` vs `prisma/schema/entities.prisma` `Person` (`fullName`, `aliases`).
22. `sensitive/unmask.controller.ts:44-49` vs `middleware/require-auth.middleware.ts:27` (`req.session` rebuilt per request).
23. `access/urgency.service.ts:84` and `dlp/viewer-token.service.ts:120`: documented as cron jobs; no Inngest function calls them.
24. `utils/fetch.ts:63` vs all callers: header `x-data-classification` is set nowhere.
25. `ops/telemetry.ts` metrics vs whole server: no `.observe/.inc/.set` outside the HTTP middleware.
26. `auth/rbac.policy.test.ts:31-35,63` vs `auth/policy/matrix.ts:84-90`.
27. `insider/jml.service.ts:118-129` vs session deletion in `auth/invite-only.hook.ts:146-148` and Better Auth sign-out: "no session row" is read as "dormant".
28. Outside scope, seen while tracing: `routes/insider.routes.ts` `acknowledge-notice` reads `(req as any).user!.id`; `requireAuth` sets `req.session.user`, not `req.user`.

### 3. Top defects by severity

#### Blocker (cannot start, or security hole)

1. `lib/auth.ts:24,69` — `@better-auth/passkey` not installed; server and every test that imports `app` fail with "Cannot find module". Fix: add the package at the Better Auth version, or remove the plugin.
2. `lib/auth.ts:65` + `prisma/schema/auth.prisma` — `User.twoFactorEnabled` column missing; user creation at first sign-in fails. Fix: add `twoFactorEnabled Boolean? @default(false)` and push the schema. Not run.
3. `env.ts:46,54,227,231,233` + `.env.example` — empty optional values fail validation and exit. Fix: map `""` to `undefined` before parsing. Not run.
4. `insider/jml.service.ts:24-27` + `routes/insider.routes.ts:15-33` — unauthenticated webhook can ban any user and revoke his access when `JML_WEBHOOK_SECRET` is unset. Fix: return `false` without a secret; sign the raw body; constant-time compare.
5. `sensitive/mask.middleware.ts:34,19,27` — protected identities are not masked (`fullName`, `aliases`, nested `person` of a protected `PersonCase`). Fix: mask at the query / serializer for `Person`, driven by `PersonCase.sensitivity` and `Person.isMinor`.
6. `access/access-request.service.ts:157-208` — two-approver rule computed, never enforced; a decided item can be re-decided. Fix: count distinct approvers before creating the grant; reject non-PENDING items.
7. `access/access-grant.service.ts:151-173` + `routes/access.routes.ts` — any INSPECTOR can revoke any grant. Fix: check owner / originating-station supervisor / admin.
8. `auth/case-access.service.ts:68` — SUPERVISOR without a station sees all stations. Fix: require `user.policeStationId` to be set and equal.
9. `agent/tools/graph-tools.ts:137-146,161-170,190-191` — agent tools return persons and paths outside the case. Fix: scope every query by case (via `PersonCase` ids or `caseId` on every hop).
10. `auth/policy/matrix.ts:84-90` — "demo" ADMIN grants on case content left in. Fix: remove; gate by `ADMIN_CASE_ACCESS` only.
11. `utils/fetch.ts:58-68` — data-classification egress policy never triggers; SENSITIVE / RESTRICTED case text can go to the external LLM. Fix: pass classification explicitly from the caller, default to the strictest.
12. `dlp/watermark.service.ts:43` — hard-coded watermark HMAC secret fallback. Fix: require the secret in production.

#### Major (feature broken)

13. `sensitive/mask.middleware.ts:14-15,33` — every `Date` in every JSON response becomes `{}`. Not run.
14. `auth/policy/matrix.ts` — money, offence, CDR, police-station, memory-fact, warrant-list and unmask routes return 403 for all roles.
15. `audit/audit.service.ts:56-70` + `middleware/audit.middleware.ts` — read audits are sent to an event nobody consumes; `withAudit` records nothing on success for its 27 write-type uses.
16. `audit/audit.service.ts:31-49` — audit hash chain never written; verification always fails; `audit-stats.service.ts:35-39` reports fabricated integrity values.
17. `middleware/mfa.middleware.ts:16-21`, `middleware/require-auth.middleware.ts:39-46` — MFA / step-up checks depend on fields that do not exist; `REQUIRE_MFA` enforces nothing.
18. `insider/jml.service.ts:118-129` — nightly job bans users who have no session row (logged-out users, admins).
19. `agent/tools/graph-tools.ts` — `LIMIT $limit` float parameter, string-vs-datetime filters, ignored `direction` / `minAmount`, wrong snapshot shape. Not run.
20. `dlp/download-budget.service.ts:149-153` — counters never reset; `:29` BigInt in JSON.
21. `ops/erasure.service.ts` — unreachable approval state; unique-constraint failure after irreversible deletes; no legal-hold check; artifacts not erased.
22. `access/access-request.service.ts:97-127` — auto-approval grants nothing.
23. `access/approver-policy.service.ts:84-105` — approvers taken from the requester's own case; approver set can be empty.
24. `app.ts:49,65-66` — global rate limit covers Inngest callbacks; `signKey` ignored.
25. `middleware/upload.middleware.ts:11-18` — xlsx / xls / txt and Windows CSV uploads rejected.
26. `auth/invite-only.hook.ts:78-81,134-137` — invite burned on failed create; role changes reverted at login.
27. `access/preliminary-inquiry.service.ts:21-32,62-75` — budget bypass, foreign inquiry id accepted.
28. `auth/policy/index.ts:27-40` — `write` / `read` grants imply `approve`, `export`, `download`.
29. `dlp/network-fence.service.ts:78-94` — registered-device mode denies everything; device id is not proof of a device.
30. `outbox-relay.ts:6-25` — duplicate sends; 5 topics dropped.
31. `ops/telemetry.ts:15-72` — 11 metrics never written.
32. `lib/auth.ts:75` — OIDC discovery URL wrong when OIDC is enabled.

#### Minor

33. `middleware/error-handler.middleware.ts:15` — `requestId` always `unknown`.
34. `middleware/audit-context.middleware.ts` — `sessionId` / `userId` never set.
35. `access/access.schemas.ts:22` — cuid check on a Better Auth user id.
36. `dlp/viewer-token.service.ts:86-103` — non-atomic single-use.
37. `utils/route-registry.ts:23` — Express 5 layer shape.
38. `auth/rbac.policy.test.ts` — 2 failing tests; `dlp/dlp.test.ts` misnamed tests.
39. `env.ts` — 8 validated keys never read; `GATEWAY_SECRET_TOKEN` required for dead code.
40. `lib/db.ts:14,21` — TLS verification off with `DB_SSL`; full query logging outside production.
41. Dead modules (11) listed in the table; `perimeter.middleware.ts:13-43` unused limiters.

### 4. Not verified

- Nothing was executed. Items marked "not run" (user-create failure, Date-to-`{}`, Neo4j `LIMIT` float rejection, BigInt 500) follow from the code and installed library source.
- Whether the `Passkey` Prisma model matches the passkey plugin schema: the package is not installed, so its schema could not be read.
- Whether Cloudflare R2 accepts `ListObjectVersions` (`ops/erasure.service.ts:77`).
- Bun's behaviour on the unhandled rejections noted (`void anchorOnLedger`, `void logAuditAction`).
- Route files, controllers, Inngest functions, graph writers and the Python services were read only where an in-scope module calls them or is called by them.

## Audit B — RAG, NL-query, memory, vectors, providers, NLP, graph, entity resolution, face recognition, explainability

Scope: `server/src/{rag,nl-query,memory,vector,vector-search,providers,nlp,graph,entity-resolution,face-recognition,explainability}` on branch `fix/full-repair`.
Method: every one of the 65 tracked files was read in full. Third-party calls were checked against the installed packages in `server/node_modules`. Nothing was run (no install, build, tests, server). `server-tsc.log` has no errors for these folders (only 2 errors, both outside scope), so every defect below is one the type checker does not catch.

Installed versions checked: `@pinecone-database/pinecone` 9.0.0, `openai` 7.15.0 (not imported anywhere in `src`), `@langchain/core` 1.2.10, `@langchain/langgraph` 1.4.15, `@langchain/langgraph-checkpoint` 1.1.5, `@langchain/openai` 1.5.13, `neo4j-driver` 6.2.0, `zod` 4.6.4, `metaphone` 2.0.1.

Status counts: working 24, partial 26, broken 10, dead 5.

---

### 1. File table

#### providers

| File | Lines | Purpose | Status | Defects (concrete, with line numbers) | Action |
|---|---|---|---|---|---|
| `providers/llm.provider.ts` | 23 | Builds the one `ChatOpenAI` used by every LLM call | broken | L12 passes `openAIApiKey: env.LLM_API_KEY`. `ChatOpenAI` 1.5.13 does not read that field (`node_modules/@langchain/openai/dist/chat_models/base.js:232` reads only `fields.apiKey`, `configuration.apiKey`, or env `OPENAI_API_KEY`). The key is silently dropped; every LLM call fails with missing credentials unless `OPENAI_API_KEY` also happens to be set. Types still declare the alias (`types.d.ts:76`), so tsc is silent. L17 `modelName` still works (base.js:234) but is the deprecated alias. `useStrongModel` can never be reached: `lib/llm-harness.ts:26` only forwards `temperature`, so `LLM_MODEL_STRONG` is unused. | fix (`apiKey:`, `model:`) |
| `providers/embedding.provider.ts` | 67 | OpenAI embeddings over raw `fetch` | working | L43 always sends `dimensions` (valid only for `text-embedding-3-*`; breaks with any other model or an OpenAI-compatible server). L20 reuses `LLM_API_KEY` but L21 uses a separate base URL: if `LLM_BASE_URL` is a non-OpenAI provider, embeddings go to `api.openai.com` with the wrong key (no `EMBEDDING_API_KEY` in `env.ts`). L21 hard-coded host fallback. No timeout, no retry. Empty string input is not rejected (OpenAI returns 400; see memory controller). L52 `as any`. | fix (small) |
| `providers/pinecone.store.ts` | 139 | `VectorStore` wrapper over Pinecone | partial | SDK call shapes are correct (see section 3). L55 default index is `PINECONE_HYBRID_INDEX_NAME ?? PINECONE_INDEX_NAME` even when `RAG_HYBRID_SEARCH_ENABLED=false`; `scripts/provision-vector-indexes.ts:53` only creates the hybrid index when the flag is true and `routes/health.routes.ts:62` checks the other index: setting the hybrid name without the flag sends all narrative and memory traffic to an index that does not exist. L37 retry test uses `error.status`, which Pinecone errors do not have (`dist/errors/base.d.ts`: only `cause`), so `withBackoff` never retries. L133-137 `stats(namespace)` returns whole-index stats (the SDK call takes no namespace). L8-22 `generateDeterministicId` is unused (vector id is the Postgres row id). L53 new client per instance; `fetchApi: safeFetch as any`. | fix |
| `providers/reranker.provider.ts` | 57 | Rerank via Pinecone / HTTP / no-op | partial | Pinecone call is correct. L43-47 `NoopRerankerProvider` returns invented scores (1.00, 0.99, ...). Defaults are `RAG_RERANK_ENABLED=true` + `RERANKER_PROVIDER='none'`, so the fake scores feed the CRAG thresholds and every retrieval is graded CORRECT (see `rag/crag.ts`). L37-39 HTTP provider assumes `{results:[{index,score}]}`; common servers return `relevance_score`, giving `undefined` scores; no auth header. | fix |
| `providers/vector-store.factory.ts` | 12 | Singleton store | working | `env.VECTOR_STORE` is a literal `'pinecone'`; every `=== 'pinecone'` check elsewhere is always true. | keep |
| `providers/vector.store.ts` | 42 | Store interface and record types | working | L33 `filter` type carries an unused `textQuery` key that would be sent to Pinecone as a metadata filter if anyone set it. L12, L41 `any`. | keep |

#### vector

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `vector/fake-pinecone.ts` | 87 | Test fakes | working | Only imported by a test. L26 "sorted by first value" comment is false (no sort). | keep (move to `test/`) |
| `vector/pinecone.store.test.ts` | 115 | Contract test | working | Half the cases test the fake against itself (L92-114). `mock.module` at L60 is pointless because L67 overwrites `pc`. | keep |
| `vector/vector-deletion.service.ts` | 72 | Delete vectors for a file / case | partial | Never deletes the `mem:<caseId>` namespace written by `memory/memory-store.ts:127,174`: case erasure leaves fact and journal vectors behind. Deletes by ids read from Postgres, so rows removed earlier leave orphans (no `deleteAll` on the namespace). `deleteEvidenceVectors` (L5-39) has no caller. Face namespace string rebuilt at L33 and L66 (third copy, see `face-vector.service.ts:13`). | fix |

#### vector-search

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `vector-search/face-vector.service.ts` | 68 | Face vector upsert / fetch / query | partial | L63 scoping is fail-open: only `INSPECTOR` is filtered, and only if `policeStationId` is truthy; an inspector with a null station, and `SUPERVISOR` / `ANALYST` / `FORENSIC_EXPERT`, search every station. L13 namespace is built from env (`opencv_sface:0.7.3` by default) and not from the engine/version the Python service reports. L10 new Pinecone client on every call. Index dimension mismatch: see cross-module M1. | fix |
| `vector-search/narrative-vector.service.ts` | 105 | Semantic search over case chunks | partial | L28-49 hybrid branch sends a sparse query vector, but ingestion (`inngest/steps/embed-index.step.ts:26-37`) never writes `sparseValues`, so "hybrid" is only the dense score multiplied by alpha. L32 builds a second Pinecone client without `safeFetch` (bypasses the egress guard). L34 hard-coded model `pinecone-sparse-english-v0`. L84 reranks to `RAG_RERANK_TOP_N` then L100 slices to `k`: with `k > 5` fewer results than asked. Near-duplicate of `rag/retriever.ts:107-179`. | fix (merge with retriever) |
| `vector-search/narrative-vector.service.test.ts` | 149 | Unit test with mocks | working | 17 `as any`. | keep |

#### rag

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `rag/analyzer.ts` | 72 | Intent routing + entity resolution | broken | L6-16 `IntentSchema` has four `.optional()` keys (`timeRange`, `start`/`end`, `language`, `proposal`) and `proposal` contains `summary: z.any()` (`state.ts:36`). `runStructuredLlm` uses `withStructuredOutput`, which for `gpt-4o*` picks `jsonSchema` (`dist/utils/output.js:25-29`) and for Zod 4 forces `strict: true` (`output.js:52-57`). OpenAI strict mode requires every property in `required`, so this request is rejected with 400 on every question. First graph node fails, so the whole chat pipeline fails. L53 `clarificationNeeded` from `resolveMentionsInCase` is dropped. A WRITE proposal needs real `personId` / `evidenceFileId` values the LLM is never given; it can only invent them. L69 `as any`. | rewrite schema (nullable instead of optional; no `z.any()`), pass resolved ids |
| `rag/crag.ts` | 79 | Grade retrieved chunks | partial | L26-27, L64-65 thresholds 0.75 / 0.25 are applied to whatever `score` is present: Pinecone cosine (usually 0.2-0.6, so real hits land in AMBIGUOUS/INCORRECT), alpha-scaled dot product (lower still), fake no-op rerank scores (always CORRECT), or the hard-coded `1.0` of small-case and lookup retrieval. L71 with small-case mode this starts one LLM call per chunk in parallel, up to about 390 per question (`retriever.ts:66`). L8 optional field makes each of those calls fail in strict mode; L46 swallows the error and marks the chunk relevant. | rewrite |
| `rag/grounding.ts` | 52 | Groundedness check | working | L43 swallows every error and returns score 0 with the unchecked answer. Schema is strict-safe (all keys required). `workflow.ts:90` replaces the answer with the LLM's "corrected" text. | keep |
| `rag/retriever.ts` | 185 | Retrieval (small-case, lookup, narrative, graph) | partial | L182-185 `executeGraphQuery` is a stub returning `[]`: GRAPH and HYBRID questions get no graph facts. L85 lookup does `contains` on the first entity only, or on the whole question text when there is none (never matches). L38 empty catch. L113-131 hybrid block duplicated from `narrative-vector.service.ts`, same faults (no sparse on ingest, client without `safeFetch`, L124 `as any`). L154-160 several children map to one parent: the same parent chunk is repeated in context. L66 small-case limit is chunk count, not tokens. | fix |
| `rag/state.ts` | 72 | Graph state + write-proposal schema | working | L36 `z.any()`. No reducers, no defaults: `correctionRounds`, `graphFacts`, `groundednessScore` are never reset between turns of a thread. | keep |
| `rag/synthesizer.ts` | 79 | Answer synthesis | partial | L53-60 production path uses `buildContext`, which emits evidence with no `[C1]` index, no chunk id and no escaping, while the prompt (L14-16) demands `[C<index>]` citations. L74-76 then returns a citation map the model could not have followed. `formatContextForSynthesis` (L28-34, with the injection wrapper) only runs when `params` is absent, i.e. in tests. L36 import in the middle of the file. | fix |
| `rag/workflow.ts` | 268 | LangGraph definition and chat entry points | broken | LangGraph API use is valid (section 3). Fails at node 1 because of `analyzer.ts` and `llm.provider.ts`. L156-161 `threadId` comes from the client and is used with no owner or case check: `getThreadMessages(threadId)` pulls another user's messages into the prompt, and L189-200 appends to that thread. L163-177 spreads `initialState` and then overwrites `intent` and sets `proposal` (not a channel; the channel is `writeProposal`), so the controller's attachment state (`controllers/nl-query.controller.ts:74-77`, which also uses `intent: 'write'` and type `ProcessEvidence`, neither valid) is always discarded. L35-44 graph intent goes to the stub. SMALLTALK is routed to retrieval and answers "Not found in this case's evidence". L182-184 returns before saving the user message when approval is pending. L104 in-process `MemorySaver` grows without bound; L261-263 creates a new thread per legacy query. L232 only INSPECTOR is checked here. L251 empty catch. 8 `as any`. | rewrite orchestration, keep node layout |

#### nl-query

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `nl-query/cypher-generator.service.ts` | 261 | Mention resolution, Cypher prompt, Cypher execution | partial | L52 posts to `/ner`; the NER service only has `/extract` and `/transliterate` (`ner-service/main.py:44,68`), so NER always returns 404 and L61 hides it: lowercase and Devanagari names are never extracted. L120 phonetic match is true for any two non-Latin strings (see `phonetic-match.service.ts`), so every Devanagari-named person becomes a candidate. L124 case-sensitive substring gives 0.95 to "Ram" in "Ramesh". L229-260 `executeNeo4jCypher`, L182 `CYPHER_PROMPT`, L159 `GRAPH_SCHEMA`, L178 `validateCypherString` have no production caller: there is no Text2Cypher path at all. L159-172 schema text says `TRANSFERRED_TO` / `associationType` / `Person.status`; the projector writes `TRANSACTS` / `type` / no status. L196 example contradicts the schema (`Person-CALLED->Phone`). L258 sets `.truncated` on an array (lost in JSON). L13-16 unused imports. L175, L192 mojibake. | fix resolution; delete or rebuild the Cypher half |
| `nl-query/cypher-validator.ts` | 175 | Guard for LLM Cypher | partial | Not on any live path. L39 assumes SQL-style `''` escaping; Cypher uses `\'`. Input `'\''` followed by code is read by the validator as a string and by Neo4j as code, so forbidden clauses pass the token check (writes are still blocked only because execution uses a read transaction). L134, L159 case scoping is `cypher.includes('$caseId')` on the raw text: a comment containing `$caseId` passes. L160-171 injection covers only the first named relationship variable; a query with no relationship variable (`MATCH (p:Person) RETURN p`) is returned unscoped. L63 depth cap only matches `*..N`; `[*1..50]` and `[*3..]` pass. L59 rejects fixed length `[*2]`. L24 `ALLOWED_CLAUSE_RE` is never used. L93-99 `LIMIT $param` gets a second `LIMIT` appended. | rewrite before any use |
| `nl-query/graph-write-executor.service.ts` | 169 | Applies an approved write proposal | partial | No database transaction: row, outbox event and audit are separate writes; audit fails closed after the data is already written. L49-58 creates a `CoOccurrence` with `occurredAt: new Date()`, reliability `CORROBORATED`, confidence 1.0 for a chat-proposed link; L113-123 `Ownership` with `confirmed: true`, 1.0; L70 hard-coded 0.8. L16, L65, L113 plain `create` on tables with unique keys: a repeat throws P2002. L9-40 ignores `relationshipType`. L147 `commitImport(id, {}, null, user, 'unknown-holder')`: empty column mapping and a placeholder account holder. L95-123 asset existence not checked here. L5 unused `AssociationType`. | fix |
| `nl-query/graph/nodes.ts` | 154 | Write-path graph nodes | partial | Four write nodes are real. Header (L4-9) describes `analyzeIntent`, `generateCypher`, tools-first, `AGENT_FREE_CYPHER`: none exist in the file; `AGENT_FREE_CYPHER` is read nowhere in `src`. L17-28 imports of all eleven graph tools, `executeNeo4jCypher`, `CYPHER_PROMPT`, `runTextLlm` etc. are unused. L32-53 `INTENT_PROMPT` and `IntentSchema` unused. L61, L84 invalid proposals throw and surface as HTTP 500. | fix (wire tools or delete imports) |
| `nl-query/graph/prompts.ts` | 30 | Old Cypher prompt | dead | `AGENTIC_CYPHER_PROMPT` has no importer. L26 would interpolate `{caseId}` into the prompt. | delete |
| `nl-query/prisma-checkpointer.ts` | 105 | `MemorySaver` + Postgres copy | partial | Signatures match the installed `MemorySaver`. `putWrites` is not persisted: after a restart the interrupt payload is gone (`snapshot.tasks[0].interrupts` empty), so the pending proposal cannot be shown again. L54 returned tuple has no `checkpoint_id` and no `pendingWrites`. L45-48 a row created by `addMessage` has `checkpointData = null`; the resulting TypeError is caught at L55. Only the latest checkpoint is kept. L76-77 creates rows with `caseId=''` / `userId=''` when config lacks them. L98 Postgres failure is only logged. In-process map never evicted. | rewrite on a real saver (or implement `putWrites`/`list`) |
| `nl-query/cypher-generator.service.test.ts` | 94 | Tests | partial | L1 `@ts-nocheck`. L4-6 writes `process.env` directly. L4 sets `OPENAI_API_KEY`, the variable the app does not define. | fix |
| `nl-query/cypher-validator.test.ts` | 244 | Tests | working | No case for `\'` escaping, `[*1..N]`, or comment-only `$caseId`; "homoglyph" test (L194) uses plain ASCII. | keep, extend |
| `nl-query/graph-write-executor.service.test.ts` | 76 | Tests | partial | L9-16 assigns mocks onto the real Prisma client object; imports the real audit service. Not verified to run. | fix |

#### memory

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `memory/context-assembler.ts` | 95 | Builds the synthesis context | partial | L62 evidence text inserted with no escaping, no chunk id, no index. L19-25 `system`, `recent`, `summary` budgets computed and never applied. L33-34 "unverified hypothesis" branch unreachable (`searchFacts` returns CONFIRMED only). L30 one embedding call plus one Pinecone query per answer; a Pinecone error fails the answer. L85-95 `screenMemoryWrite` has no caller, so memory writes are unscreened. L12 `any[]`. | fix |
| `memory/memory-consolidation.job.ts` | 76 | Nightly summarise / expire | dead | Not registered in `inngest/index.ts`. L58 writes `status: 'EXPIRED' as any`; `FactStatus` has no `EXPIRED` (`prisma/schema/memory.prisma`), so the step would throw before L62. L16-19 loads every message of every active thread. Comments L58-61 are leftover model deliberation. | rewrite or delete |
| `memory/memory-erasure.service.ts` | 74 | Erase / expire / export memory | broken | L35-42 and L64-71 call `logAuditAction` with `actorId` / `targetId` / `targetType`; the function reads `userId` / `resourceType` / `resourceId` (`audit/audit.service.ts:74-84`). `resourceType` is a required column, and L36 `'DELETE'` is not in `AuditAction` (it has `ERASE`). The audit write throws: `eraseThread` fails after L30 has already redacted, and `exportCaseMemory` always throws. L30 leaves `ChatThread.checkpointData`, `ThreadSummary` and the in-memory checkpoints untouched, so the erased text still exists. L45-58 `cleanupExpiredThreads` has no caller and no legal-hold check; L15 "we'll mock it for now". | fix |
| `memory/memory-store.ts` | 197 | Threads, facts, journal | partial | L76 `getThreadMessages` has no user or case filter (see `workflow.ts` IDOR). L104-107 "latest" fact chosen by `id desc` on cuids; hash chain has no lock. L111-131 row is created before the vector upsert with no rollback or retry. L136 `updateFactStatus` ignores `userId`, writes no audit, leaves rejected facts in Pinecone. L146-163 fetches `topK` from Pinecone and then drops non-CONFIRMED rows. L168 `addJournalEntry` has no caller. L181 `controllers/memory.controller.ts:67` calls `searchJournal(caseId, '', 100)`: an empty string cannot be embedded, so the journal endpoint errors. | fix |
| `memory/memory-store.test.ts` | 75 | Tests | working | Covers only three happy paths. | keep |

#### nlp

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `nlp/ner-client.service.ts` | 66 | Client for the NER service | broken | L45 sends `{ texts: [...] }` and L55 expects an array back. The service takes `{ text: str }` and returns one object (`ner-service/main.py:16-17,44-66`). FastAPI rejects the body with 422, the client retries 3 times and throws; `inngest/steps/extract-entities.step.ts:16` therefore fails for every file. L56-63 retries 4xx as well. | fix (one request per text, or add a batch endpoint) |
| `nlp/relation-extraction.service.ts` | 14 | Trim / lowercase relations | working | None. | keep |
| `nlp/transliterate.service.ts` | 31 | Devanagari to Latin | broken | L18 sends a JSON string with no `Content-Type` header (default `text/plain`); the FastAPI endpoint needs `application/json`, so it answers 422 and L22-24 silently returns the lowercased original. Transliteration never happens. L13 `(env as any)` plus hard-coded `http://localhost:8000`. L28 swallowed error. No timeout. | fix |

#### graph

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `graph/neo4j.client.ts` | 57 | Driver + session helpers | partial | L20 always passes `encrypted`. With a `neo4j+s://` or `bolt+s://` URI the driver throws "Encryption/trust can only be configured either through URL or config, not both" (`node_modules/neo4j-driver/lib/index.js:212-213`) at import time, so the server cannot start against Aura or any TLS URI. For plain `bolt://` the expression is always `ENCRYPTION_OFF`. L18-19 hard-coded pool settings. Default password `password` in `env.ts`. | fix (drop `encrypted`) |
| `graph/graph-projector.service.ts` | 264 | Postgres to Neo4j projection | partial | L178 writes `TRANSACTS`; writers, prompt schema and agent tools use `TRANSFERRED_TO`. L211 sets `type`; writer and prompt use `associationType`. L42-46 no `status` on Person. L198-213, L215-235, L250-264 associations, ownerships and mentions are not per-case rows but are merged by row id and stamped with the current `caseId`: a person in two cases has these edges re-stamped to whichever case projected last, and the other case loses them under `r.caseId = $caseId`. Nothing is ever removed (deleted rows stay in the graph). `PhysicalProximity` is never projected though indexed. L237-248 auto-commit batches, no transaction, no retry. | fix |
| `graph/schema/apply-constraints.ts` | 63 | Applies constraints/indexes | working | L20-21 indexes `TRANSACTS` only; L38-39 indexes `PHYSICAL_PROXIMITY`, which nothing writes. Statement syntax is valid for Neo4j 5. | keep, align types |
| `graph/schema/constraints.cypher` | 24 | Same list as a file | dead | Not referenced anywhere; second source of truth; lacks the three `DROP` lines. | delete |
| `graph/writer/index.ts` | 16 | Barrel | working | Only scripts import it (`scripts/demo-data.ts`, `scripts/dev/seed-graph.ts`). Header claims it is called after confirms; only `syncPersonNode` is, directly. | keep |
| `graph/writer/person.writer.ts` | 35 | MERGE Person | working | Sets `status` and `syncedAt`, which the projector does not. | keep |
| `graph/writer/call.writer.ts` | 50 | MERGE CALLED | working | Script-only. | keep |
| `graph/writer/co-occurrence.writer.ts` | 43 | MERGE CO_OCCURRED_WITH | working | No caller at all. | keep or delete |
| `graph/writer/association.writer.ts` | 40 | MERGE ASSOCIATED_WITH | partial | L22-26 never sets `caseId`: the edge is invisible to every case-scoped query. No caller. | fix or delete |
| `graph/writer/ownership.writer.ts` | 38 | MERGE OWNS | partial | L24-26 never sets `caseId`. L23 label is string-interpolated from `assetLabel: string` (not an enum; backtick in the value breaks out). | fix |
| `graph/writer/transaction.writer.ts` | 49 | MERGE TRANSFERRED_TO | partial | L27 relationship type differs from the projector. L24, L26 write `number`; everything else uses `accountNumber`. Used by the demo/seed scripts, so the demo graph has a different shape from a projected one. | fix |
| `graph/analytics/centrality.service.ts` | 76 | PageRank / degree / betweenness | broken | L21-34 Cypher is syntactically invalid: three `UNION ALL` branches ending in `WITH`, then a closing `}` at L34 with no opening `CALL {`. Always a syntax error. L42-57 passes the projection result `g` (a map) where GDS expects the graph name string. L21, L26 `OWNS` hops are not case-scoped. L46-52 three chained streams form an N-cubed join. | rewrite |
| `graph/analytics/community.service.ts` | 53 | Louvain | broken | L29, L35 same map-for-name error. `gds.graph.project` and `gds.util.asNode` are not in the procedure allowlist in `docker-compose.yml:125` / `docker-compose.dev.yml:8`. L35 dropping the graph once per result row: later rows find no graph. | rewrite |
| `graph/analytics/link-prediction.service.ts` | 68 | Common neighbours / Jaccard / Adamic-Adar | broken | L51-53 `LIMIT $topK` with a JavaScript number: the driver sends a float and Neo4j rejects a non-integer LIMIT. Needs `neo4j.int(topK)` or `toInteger($topK)`. Depends on `ASSOCIATED_WITH.caseId`, which only the projector sets (and clobbers). | fix |
| `graph/analytics/analytics.test.ts` | 59 | Integration test | broken | L22 returns (passes) when Neo4j is unreachable. L55 runs `MATCH (n) DETACH DELETE n` against whatever `NEO4J_URI` points to: it wipes the whole database. Calls the syntactically invalid centrality query. Never calls `getCaseCommunities` (L4 unused). | rewrite (isolated DB, delete only own nodes) |
| `graph/anomaly/anomaly-detection.service.ts` | 106 | Transaction outliers | working | Header (L4-12) promises per-account rolling z-score and call-burst detection; code is one global z-score plus IQR. L43-48 crude quartiles. | keep, fix header |
| `graph/anomaly/anomaly-detection.service.test.ts` | 68 | Tests | working | L12-14 mocks an unused model. | keep |

#### entity-resolution

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `entity-resolution/fuzzy-match.service.ts` | 20 | Levenshtein ratio | working | None. | keep |
| `entity-resolution/fuzzy-match.service.test.ts` | 31 | Tests | working | None. | keep |
| `entity-resolution/name-variant-match.service.ts` | 32 | Indian name normaliser | working | L18-22 global replacements (`w`→`v`, `sh`→`s`) also merge unrelated names; L8 TODO. | keep |
| `entity-resolution/name-variant-match.service.test.ts` | 41 | Tests | working | None. | keep |
| `entity-resolution/phonetic-match.service.ts` | 11 | Metaphone equality | partial | L10 `metaphone()` returns `''` for input with no A-Z letters (`node_modules/metaphone/index.js:14-32`), so any two Devanagari names "match" (`'' === ''`). | fix (return false on empty code) |
| `entity-resolution/resolution-confidence.ts` | 53 | Tier helper | dead | Only its own test imports it. Exports a second, different `ConfidenceTier` (see `face-recognition/calibration.service.ts:6`). Docs referenced in the header were not checked. | delete or use |
| `entity-resolution/resolution-confidence.test.ts` | 36 | Tests | working | Tests dead code. | follow the module |
| `entity-resolution/secondary-signal.service.ts` | 17 | Corroboration bonus | dead | No importer. | delete or use |

#### face-recognition

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `face-recognition/calibration.service.ts` | 55 | Score to tier | partial | L40 key is `${FACE_MATCH_ENGINE}:${FACE_MATCH_ENGINE_VERSION}` = `opencv_sface:0.7.3` with the defaults in `env.ts`; `server/face-calibration.json` has `insightface:0.7.3` and `opencv_sface:2021dec`. Default configuration is always `UNCALIBRATED`. L48 a score below LOW is also reported as `UNCALIBRATED`. L24 path from `process.cwd()`. Provenance of the numbers in the JSON not verified. | fix |
| `face-recognition/face-clustering.service.ts` | 136 | DBSCAN over unknown faces | partial | L106-133 every run detaches all faces and creates new `FaceCluster` rows; old rows are never deleted and officer-given labels are lost; labels restart at `#1` each run. L82-89 one Pinecone fetch per face, sequential. L17 zero-norm vector gives NaN. L94 `eps` hard-coded for all engines. L74 unused include. | fix |
| `face-recognition/face-match.service.ts` | 101 | Candidate ranking | partial | L52 checks whether the gallery face was rejected for its own person; a rejection of the probe face against a candidate (`RejectedFacePair{faceId: probe, personId}`) is never consulted, so rejected candidates reappear. L85 condition is unreachable in practice (tier is `UNCALIBRATED` whenever the score is below LOW or calibration is missing), so there is no minimum score: every nearest neighbour is returned as a candidate. L7, L27, L41 `any`. | fix |

#### explainability

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `explainability/graph-explainer.service.ts` | 81 | Text for analytics results | working | Text is fixed regardless of value: L56 "high likelihood" for any score, L42 "strongly connected", L73 "unusual volume". L65 only positive z and a hard-coded 3. L19-31 only `pagerank` is ever produced upstream. | keep, soften wording |

---

### 2. Cross-module mismatches

- **M1. Face vector dimension.** Default engine `opencv_sface` produces 128 values (`face-recognition-service/engines/sface_engine.py:66`). `scripts/provision-vector-indexes.ts:46-50` creates the face index with a hard-coded 512 ("InsightFace buffalo_l"). Every face upsert with the default configuration is rejected by Pinecone. There is no single source of truth for the face dimension (the service returns `dim`, `FaceEmbedding.dim` stores it, nothing compares it).
- **M2. Text embedding dimension.** One source of truth exists: `env.EMBEDDING_DIM` is used by the embedder (`embedding.provider.ts:19,43`) and by provisioning (`provision-vector-indexes.ts:41,56`). Metric is cosine for the plain index, dotproduct for the hybrid one. An already-created index is never compared with the env value.
- **M3. Index selection.** `pinecone.store.ts:55` prefers the hybrid index name whenever it is set; provisioning creates it only when `RAG_HYBRID_SEARCH_ENABLED` is true; the health route checks `PINECONE_INDEX_NAME`.
- **M4. Hybrid search is one-sided.** Query side sends sparse vectors (`narrative-vector.service.ts:33-47`, `retriever.ts:119-130`); ingest (`embed-index.step.ts`) and the reconciler write dense values only.
- **M5. Graph relationship types.** Projector: `TRANSACTS`, `INVOLVED_IN`. Writers, `GRAPH_SCHEMA` prompt, `agent/tools/graph-tools.ts:58,303-314`: `TRANSFERRED_TO`. `graph-tools.ts:127`: `LINKED_TO_CASE`, which nothing writes. Constraints index `TRANSACTS` and `PHYSICAL_PROXIMITY` (never written). Money-flow tools return data only on the demo/seed graph.
- **M6. Graph property names.** `ASSOCIATED_WITH.type` (projector L211) vs `associationType` (writer L23, prompt). `BankAccount.accountNumber` (projector, tools) vs `number` (transaction writer L24,26). `Person.status` in writer and prompt, absent in projector. `OWNS.assetType/createdAt` in writer and prompt, absent in projector.
- **M7. `caseId` on edges.** Queries scope by `r.caseId`. Association and ownership writers never set it; the projector sets it on global rows and overwrites it per projection.
- **M8. Erasure vs graph shape.** `ops/erasure.service.ts:94` deletes `MATCH (n) WHERE n.caseId = $caseId`; only `Evidence` nodes carry `caseId`, and relationships are matched by nothing.
- **M9. NER service contract.** `ner-client.service.ts:45` `{texts}` → service `{text}`; `cypher-generator.service.ts:52` `/ner` → no such route; `transliterate.service.ts:18` no JSON content type.
- **M10. Audit helper arguments.** `memory-erasure.service.ts` uses `actorId/targetId/targetType/caseId` and action `DELETE`; `logAuditAction` reads `userId/resourceType/resourceId` and the enum has `ERASE`. `graph-write-executor.service.ts:161` passes `caseId`, which the helper drops.
- **M11. Controller vs workflow state.** `nl-query.controller.ts:74-77` sends `intent: 'write'` and `proposal: {type: 'ProcessEvidence'}`; the state uses `'WRITE'`, channel `writeProposal`, and has no such proposal type; `workflow.ts:173-175` overwrites both anyway. Controller reads `result.cypher` and `cypherAttempts`, which the workflow never returns.
- **M12. LLM key variable.** App defines `LLM_API_KEY`; `ChatOpenAI` falls back to `OPENAI_API_KEY`; the unit test sets `OPENAI_API_KEY`.
- **M13. Face engine/version.** `env.ts` defaults pair engine `opencv_sface` with version `0.7.3` (the InsightFace version); calibration file and `calibrate-faces.py:40-41` use `opencv_sface:2021dec`.
- **M14. Rerank defaults.** `RAG_RERANK_ENABLED=true`, `RAG_RERANK_MODEL='pinecone-rerank-v0'`, but `RERANKER_PROVIDER='none'`.
- **M15. GDS allowlist.** Compose files allow five procedures; the analytics queries also need the `gds.graph.project` aggregation function and `gds.util.asNode`.
- **M16. `LIMIT $limit` in agent tools.** `agent/tools/graph-tools.ts` (L131, 142, 196, 245, 265, 285, 307, 312, 317, 340, 409) uses the same float-LIMIT pattern as link prediction and no `neo4j.int` appears in that file (outside this scope; reported for the owner of `agent/`).
- **M17. Duplicated modules.** `vector/`, `vector-search/` and `providers/` split one concern three ways. `searchCaseNarrative` and `retrieveNarrative` are two copies of the same retrieval. Face namespace string is built in three places. Constraints exist as a TS array and a `.cypher` file. `cleanupExpiredThreads` exists here and in `inngest/functions/`. Two `ConfidenceTier` types. Two `IntentSchema`s (`rag/analyzer.ts:6`, `nl-query/graph/nodes.ts:46`).

---

### 3. Third-party API verification

| Call family | Where | Result | Evidence |
|---|---|---|---|
| Pinecone `new Pinecone({apiKey, fetchApi})` | `pinecone.store.ts:53`, `reranker.provider.ts:13` | OK | `dist/data/vectors/types.d.ts:12,20` |
| Pinecone `pc.index(name).namespace(ns)` | `pinecone.store.ts:63,75,103,123,134` | OK | `dist/pinecone.d.ts:649`, `dist/data/index.d.ts:614` |
| Pinecone `upsert({records})` | `pinecone.store.ts:69` | OK | `dist/data/vectors/upsert.d.ts` (`UpsertOptions.records`) |
| Pinecone `query({vector, sparseVector, topK, filter, includeMetadata})` | `pinecone.store.ts:78-84` | OK; `undefined` filter/sparse accepted | `dist/data/vectors/query.d.ts`, validator in `query.js` |
| Pinecone `fetch({ids})` → `result.records` map | `pinecone.store.ts:106-107` | OK | `dist/data/vectors/fetch.d.ts` |
| Pinecone `deleteMany({ids})` | `pinecone.store.ts:128` | OK | `dist/data/vectors/deleteMany.d.ts` |
| Pinecone `describeIndexStats()` | `pinecone.store.ts:136` | OK, but not namespace-scoped as the wrapper implies | `dist/data/vectors/describeIndexStats.d.ts` |
| Pinecone error `.status` | `pinecone.store.ts:37` | Wrong: errors expose no `status` | `dist/errors/base.d.ts:20-24`, no `this.status` in `errors/http.js` |
| Pinecone `inference.rerank({model, query, documents, topN, returnDocuments})` → `data[].index/score` | `reranker.provider.ts:17-24` | OK | `dist/inference/rerank.d.ts`, `models/RankedDocument.d.ts:23,29` |
| Pinecone `inference.embed({model, inputs, parameters:{inputType, truncate}})` → `sparseIndices/sparseValues/vectorType` | `narrative-vector.service.ts:33-46`, `retriever.ts:119-128` | OK | `dist/inference/embed.d.ts`, `embed.js` (renames `inputType`), `models/SparseEmbedding.d.ts:23,29` |
| Pinecone `createIndex({name, dimension, metric, spec.serverless})` | `scripts/provision-vector-indexes.ts:24` (outside scope) | Shape present in SDK; values wrong for faces (M1) | `dist/pinecone.d.ts:144-173` |
| Pinecone model ids `pinecone-sparse-english-v0`, `pinecone-rerank-v0` | hard-coded / env default | Not verifiable offline | none |
| OpenAI embeddings REST body `{input, model, dimensions}` | `embedding.provider.ts:34-45` | Matches the public API for `text-embedding-3-*`; not executed | no SDK involved |
| `openai` SDK 7.x | none | Not imported anywhere in `src` | grep |
| `ChatOpenAI({openAIApiKey, ...})` | `llm.provider.ts:11-21` | Wrong: field ignored | `@langchain/openai/dist/chat_models/base.js:226-232` |
| `ChatOpenAI` `modelName`, `temperature`, `maxRetries`, `timeout`, `configuration.baseURL/fetch` | `llm.provider.ts` | OK | `base.js:234-236`, `base.d.ts:179` |
| `withStructuredOutput(zod4Schema)` | `lib/llm-harness.ts:76` used by analyzer / crag / grounding | Call exists; default method `jsonSchema` with `strict: true` for Zod 4; schemas with optional keys are not strict-compatible | `dist/utils/output.js:20-34,50-66`, `chat_models/completions.js:23` |
| `ChatPromptTemplate.fromMessages`, `PromptTemplate.fromTemplate`, `StringOutputParser`, `.pipe()` | `retriever.ts:15-34`, `cypher-generator.service.ts:182`, harness | OK (tsc clean; templates contain no stray braces) | `@langchain/core` 1.2.10 |
| LangGraph `Annotation.Root`, `StateGraph`, `START/END`, `addConditionalEdges`, `compile({checkpointer})`, `interrupt()`, `new Command({resume})`, `getState().next/.tasks[].interrupts` | `state.ts`, `workflow.ts`, `nodes.ts:123` | OK | `@langchain/langgraph/dist/index.d.ts` exports; unknown input keys are filtered, not rejected (`dist/graph/state.js:625`) |
| `MemorySaver.getTuple(config)` / `put(config, checkpoint, metadata)` overrides | `prisma-checkpointer.ts:30,65` | Signatures OK; `putWrites` / `list` / `deleteThread` not extended | `@langchain/langgraph-checkpoint/dist/memory.d.ts:13-17`, `memory.js:86-152,205+` |
| neo4j `driver(uri, auth.basic, {encrypted,...})` | `neo4j.client.ts:14-22` | Wrong for `+s` schemes | `neo4j-driver/lib/index.js:212-213` |
| neo4j `session({defaultAccessMode})`, `executeRead(work, {timeout})`, `tx.run`, `session.close()` | `neo4j.client.ts:31-55` and all writers | OK; every session is closed in `finally` | neo4j-driver 6.2.0 types (tsc clean) |
| neo4j integer handling | `community.service.ts:46`, `link-prediction.service.ts:61`, `cypher-generator.service.ts:247` | Reads handled; write side sends JS numbers as floats; `LIMIT $topK` breaks (`link-prediction.service.ts:51`) | driver behaviour; not executed |
| GDS `gds.graph.project(...)` aggregation, `gds.pageRank/degree/betweenness/louvain.stream`, `gds.graph.drop`, `gds.util.asNode` | `centrality.service.ts`, `community.service.ts` | Names exist in GDS 2.x; usage wrong (map passed as graph name; allowlist; invalid surrounding Cypher). Not executed. | GDS documentation; `docker-compose.yml:124-125` |
| APOC | none in scope | Not used (only a comment at `ownership.writer.ts:18`) | grep |
| Cypher DDL (`CREATE CONSTRAINT ... REQUIRE ... IS UNIQUE`, relationship property indexes, `DROP CONSTRAINT ... IF EXISTS`) | `apply-constraints.ts` | Valid Neo4j 5 syntax; not executed | none |
| `fastest-levenshtein` `distance`, `metaphone` named export | entity-resolution | OK | `node_modules/metaphone/index.js:13` |

Env handling in scope: no undefined env variables are read. Direct `process.env` access only in `nl-query/cypher-generator.service.test.ts:4-6`. `(env as any).NER_SERVICE_URL` at `transliterate.service.ts:13` is unnecessary (the key exists).

---

### 4. Top defects by severity

#### Blocker

1. `providers/llm.provider.ts:12` — API key passed under a name `ChatOpenAI` 1.5.13 ignores. Use `apiKey: env.LLM_API_KEY`.
2. `rag/analyzer.ts:6-16` (+ `rag/state.ts:36`) — schema not valid for OpenAI strict structured output; first node of every chat fails. Make optional keys `.nullable()` and required, remove `z.any()`.
3. `rag/retriever.ts:182-185` — graph retrieval is a stub; no code path calls the graph tools or any Cypher. Graph questions always answer "Not found".
4. `nlp/ner-client.service.ts:45,55` — request/response shape does not match the NER service; entity extraction fails for every file.
5. `graph/analytics/centrality.service.ts:21-57` — invalid Cypher (unbalanced `}`, `UNION` branches without `RETURN`), plus map used as graph name.
6. `graph/analytics/community.service.ts:18-35` — map used as graph name; required GDS functions not allowlisted.
7. `graph/analytics/link-prediction.service.ts:51-53` — float `LIMIT` parameter.
8. `scripts/provision-vector-indexes.ts:46-50` vs default engine — face index 512 vs 128-value vectors (M1).
9. `graph/neo4j.client.ts:20` — `encrypted` option makes the driver throw for `neo4j+s://` / `bolt+s://` URIs.
10. `memory/memory-erasure.service.ts:35-42,64-71` — wrong audit arguments and enum value; erase throws after redacting, export always throws.

#### Major

11. `rag/workflow.ts:156-161,189-200` + `memory/memory-store.ts:76` — client-supplied `threadId` used without owner/case check (reads and writes another user's thread).
12. `graph/graph-projector.service.ts:178,211,198-264` — relationship/property names differ from writers, prompt and tools (M5, M6); `caseId` on global edges overwritten per projection (M7); nothing is ever removed.
13. `rag/crag.ts:26-27,64-71` + `providers/reranker.provider.ts:43-47` — thresholds applied to incomparable or invented scores; up to hundreds of parallel LLM calls per question in small-case mode.
14. `rag/synthesizer.ts:53-60` + `memory/context-assembler.ts:62` — live context has no citation indices and no untrusted-text wrapping; returned citation map is not grounded in what the model saw.
15. `nl-query/cypher-generator.service.ts:52` — NER route does not exist; `entity-resolution/phonetic-match.service.ts:10` — any two non-Latin names match. Hindi-script names cannot be resolved correctly.
16. `nlp/transliterate.service.ts:16-24` — missing JSON content type; always falls back silently.
17. `face-recognition/face-match.service.ts:52,85` — rejection check tests the wrong pair; no effective minimum score. `face-recognition/calibration.service.ts:40` — default env never matches a calibration key.
18. `nl-query/graph-write-executor.service.ts:49-58,113-123,147` — approved chat proposals stored as `CORROBORATED` / confidence 1.0 / `confirmed: true` with an invented timestamp; CSV import called with empty mapping and placeholder holder; no transaction.
19. `nl-query/prisma-checkpointer.ts` — interrupt payload not persisted; restored tuple incomplete; unbounded in-process store.
20. `nl-query/cypher-validator.ts:39,63,134,159-171` — string-escape bypass, depth-cap bypass, case scoping by substring, no scoping for node-only queries. Not on a live path today; must not be wired in as is.
21. `providers/pinecone.store.ts:55` — index choice ignores the hybrid flag (M3); hybrid search has no sparse data on the ingest side (M4).
22. `vector-search/face-vector.service.ts:63` — station scoping is fail-open.
23. `graph/analytics/analytics.test.ts:55` — deletes every node in the configured database; passes silently when Neo4j is down.
24. `vector/vector-deletion.service.ts` and `memory/memory-erasure.service.ts:30` — erasure leaves `mem:` vectors, checkpoint data and thread summaries.
25. `memory/memory-store.ts:181` with `controllers/memory.controller.ts:67` — journal listing embeds an empty string; `addJournalEntry` is never called.
26. `face-recognition/face-clustering.service.ts:106-133` — clusters recreated on every run, old rows and labels orphaned.

#### Minor

27. `providers/pinecone.store.ts:29-46` — retry logic never triggers; L8-22 unused id helper; L133 misleading `stats`.
28. `providers/embedding.provider.ts:21,43` — hard-coded host; `dimensions` always sent; no timeout/retry; no separate embedding key.
29. `rag/workflow.ts:163-177` — `proposal` is not a channel; `correctionRounds` / `graphFacts` not reset; SMALLTALK goes to retrieval; L251 empty catch.
30. `rag/retriever.ts:38,85,154-160` — swallowed error; weak lookup; duplicate parent chunks.
31. `nl-query/graph/nodes.ts:4-9,17-53` — header describes code that is not there; large block of unused imports and an unused prompt/schema.
32. Dead files: `nl-query/graph/prompts.ts`, `memory/memory-consolidation.job.ts` (also invalid enum at L58), `graph/schema/constraints.cypher`, `entity-resolution/resolution-confidence.ts`, `entity-resolution/secondary-signal.service.ts`; dead exports: `deleteEvidenceVectors`, `cleanupExpiredThreads` (memory copy), `screenMemoryWrite`, `executeNeo4jCypher`, `CYPHER_PROMPT`, `validateCypherString`, `getCalibrationReport`.
33. `graph/writer/association.writer.ts`, `ownership.writer.ts` (no `caseId`; interpolated label), `transaction.writer.ts` (`number` vs `accountNumber`).
34. `graph/anomaly/anomaly-detection.service.ts:4-12` and `explainability/graph-explainer.service.ts:42,56,65,73` — documentation and explanation text claim more than the code computes.
35. `nl-query/cypher-generator.service.test.ts:1,4-6` — `@ts-nocheck`, direct `process.env`.
36. Hard-coded values: `pinecone-sparse-english-v0` (two files), `eps = 0.35`, pool sizes, `http://localhost:8000`, score thresholds, 0.8 / 1.0 confidences.
37. Duplication listed in M17.

---

### 5. Not verified

- Nothing was executed. The OpenAI strict-schema rejection, the Neo4j float-LIMIT error, the GDS map/graph-name error, the GDS allowlist effect on functions, the FastAPI 422 responses and the Pinecone dimension rejection are derived from the installed library code and the services' source, not from a run.
- Whether the local `.env` files also define `OPENAI_API_KEY` (which would mask blocker 1): env files were not read (the read was refused by the permission system and not retried).
- Pinecone hosted model ids and the real state of any existing Pinecone index.
- How the outbox dispatcher maps `payload` to the `graph.project` event data.
- Whether the three test files that touch the real Prisma client or Neo4j run at all.
- Origin of the numbers in `server/face-calibration.json`.

## Audit C — server HTTP layer (controllers, routes, services, repositories, openapi, dashboard, evidence, storage, export, case-export, offence, jobs)

Branch `fix/full-repair`. Read-only audit. All paths are relative to `server/src/` unless they start with `server/`.
Scope: 83 files read in full (plus about 30 files outside the scope, read only to check what the in-scope code calls).

How this was checked: every file read line by line; Prisma names checked against `server/prisma/schema/*.prisma`; third-party APIs checked in `server/node_modules`; `server-tsc.log` read.
`tsc --noEmit` reports only 2 errors in the whole server and none in these folders. So imports, exports and Prisma model/field names resolve. The defects below are runtime and logic defects, mostly hidden behind `any`, `as any`, `// @ts-ignore` and untyped `req.body`.
Nothing was run. Items marked **(not run)** are conclusions from reading code and library source, not from execution.

Effective permissions used in this report (from `auth/policy/matrix.ts:14-100` + `auth/policy/index.ts:18-43`):

| Permission asked by a route | Roles that actually pass |
|---|---|
| `cdr:*`, `money:*`, `offence:*`, `policeStation:read`, `policeStation:write`, `warrant:read`, `person:viewSensitive`, `case:write` | **nobody** (no grant in the matrix; `manage` does not imply `read`/`write`) |
| `case:read`, `evidence:read`, `graph:read`, `person:read` | INSPECTOR, SUPERVISOR, ANALYST, FORENSIC_EXPERT, ADMIN (ADMIN is then refused by the case-level check unless `ADMIN_CASE_ACCESS=true`) |
| `case:create`, `case:update`, `evidence:upload` | INSPECTOR, SUPERVISOR, ADMIN |
| `case:archive`, `case:export`, `graph:approveWrite`, `warrant:approve` | SUPERVISOR |
| `graph:proposeWrite`, `entityResolution:*`, `face:decide`, `warrant:request`, `crossCaseSearch:read`, `accessRequest:write` | INSPECTOR, SUPERVISOR |
| `accessRequest:read` | INSPECTOR, SUPERVISOR, ADMIN |
| `map:read` | INSPECTOR, SUPERVISOR, ANALYST, ADMIN |
| `evidence:verify` | all except AUDIT_LOGGER |
| `auditLog:read` | SUPERVISOR, ADMIN, AUDIT_LOGGER |
| `audit:verify` | ADMIN, AUDIT_LOGGER |
| `userManagement:*`, `system:config` | ADMIN |
| `tripwire:*`, `insider:manage` | AUDIT_LOGGER |

---

### 1. File table

Status: working = does what it says; partial = runs but has real defects; broken = the main path fails; dead = not used or placeholder.

#### controllers/

| File | Lines | Purpose | Status | Defects (concrete, with line numbers) | Action |
|---|---|---|---|---|---|
| `controllers/case.controller.ts` | 86 | Case create / list / get / update / archive | partial | L29: creates the case but no `CaseAssignment` for the creator, so an INSPECTOR gets 403 on his own new case (`case-access.service.ts:76-108`). L25: only INSPECTOR is held to his own station; SUPERVISOR and ADMIN can create for any station. L51+61: `updateCaseBodySchema` contains `status` and `policeStationId`, so `PATCH` can set `ARCHIVED` (skips the `case:archive` permission and the legal-hold check at L76) or move the case to another station. L71+85: archive `reason` is validated, then thrown away (not stored, not audited). L37, L76, L80, L84: `as any` because the repository is typed with the Zod `Case` type that lacks `legalHold`, `classification`, `firYear`. No success audit for create/update/archive (see X-5). | fix |
| `controllers/cdr.controller.ts` | 188 | 12 CDR analysis handlers | partial | Code is consistent with `cdr/*` services. Unreachable: route asks `cdr:read`, no role has it (B1). L50: read audit goes to an Inngest event nobody consumes (X-4). L173: tower CSV comes as a JSON string field, capped by the global 1 MB JSON limit (`app.ts:62`). L172-187: global tower master is gated by a per-case permission. L77 etc.: `safeParse` + manual 400 instead of `.parse()` (against PATTERNS.md §3; cosmetic). | fix (after RBAC fix) |
| `controllers/entity-resolution.controller.ts` | 308 | Candidate list/get, confirm (merge), reject, bulk reject, undo | partial | L12-18: `getSessionUser` drops `policeStationId`, so for a SUPERVISOR `buildCaseScope` uses `'__none__'` and he only sees assigned cases. L21+27: `status` from the query is passed unvalidated into Prisma (bad value = 500). L46-71: `getCandidate` has no case check: any INSPECTOR/SUPERVISOR can read any candidate with both persons, face embeddings, phones, vehicles, bank accounts. L76, L231: `req.body.reason` throws `TypeError` when the request has no JSON body (Express 5 / body-parser 2 leaves `req.body` undefined). L180-183: the candidate being confirmed gets `sourcePersonId = targetId` (self pair). L153-174: `updateMany` moves can hit unique constraints (P2002) and abort the merge; co-occurrence/association rows can become self-loops. L200-205, L300-305: outbox topics `person.merged` / `person.unmerged` have no Inngest consumer (X-6), so Neo4j is never updated. L218-223, L253-258: ledger anchor uses type `EVIDENCE_HASH` for an ER decision; failure only logged. L263-279: `bulkReject` has no case check and no validation that `ids` is a string array. L281-309: `undoMerge` only sets `undoneAt` and clears `mergedIntoId`; case links, faces, ownerships, aliases stay on the target although `sourceSnapshot` was saved for this. Route asks `entityResolution:decide`, the matrix has a separate `unmerge` grant for SUPERVISOR only. | fix (rewrite `undoMerge`) |
| `controllers/evidence.controller.ts` | 368 | Upload, list, details, viewer session, tile, working-copy download, verify, reprocess, timeline, import preview/commit | broken | L95-101 and L115-124: full `EvidenceFile` rows are sent through `res.json`; `sizeBytes` is `BigInt` (`evidence.prisma:38`), there is no `BigInt.prototype.toJSON` anywhere in the repo, so `JSON.stringify` throws: `GET /api/evidence/cases/:caseId` returns 500 as soon as the case has one file, `GET /api/evidence/:id` always 500. The same rows also expose `storageKey`, against the comment at L175. L365: `(req as any).user!.id`, but `requireAuth` only sets `req.session`: `importCommitController` always throws `TypeError` (500). L363+366: passes `profileId` (string from body) where `commitImport` expects `profile: ImportProfileDef \| null` (`importers/import.service.ts:94-100`). L44-51: `sourceType` is never read from the form and never passed to `ingest`; nothing else sets `EvidenceFile.sourceType`, so `previewImport`/`commitImport` always answer 400 "File must be classified…" and the tabular pipeline always fails (X-7). L33: busboy has no `fileSize` limit (the 50 MB limit lives in the unused multer middleware); non-multipart request makes `busboy()` throw = 500 instead of 400. L69-78: on a busboy `error` the promise is never resolved or rejected: request hangs. L164: `totalPages = mime === pdf ? 1 : 1` (always 1; multi-page PDFs cannot be paged). L271+294: `stepUpRequired` only sets a response header, the file is still sent. L291: raw file name inside `Content-Disposition`; a Hindi or quoted file name makes Node throw `ERR_INVALID_CHAR` (500). L278+290: `embedInvisibleWatermark` posts every file as `image/png` and silently returns the original on failure (`dlp/watermark.service.ts:111-134`), the response still carries `X-Watermark-Id`. L299-310: `verifyEvidence` is a placeholder: returns `verified: true` without hashing or ledger check, and has neither permission nor case check (any logged-in user gets the SHA-256 of any evidence id). L312-341: reprocess does not check current status; L4, L10: unused imports. | rewrite |
| `controllers/face-recognition.controller.ts` | 198 | Confirm / reject a face match, face search by image | broken | L130-140: builds an npm `form-data` object and gives it to global `fetch` with only `serviceHeaders()`: no `multipart/form-data; boundary=…` header, and `form-data` is a legacy stream, not a WHATWG body. The Python service cannot parse it **(not run)**. Correct: global `FormData` + `Blob`, as `dlp/watermark.service.ts:115-124` already does. L183-193: audit action `'FACE_MATCH_SEARCH'` is not in `enum AuditAction` (`audit.prisma`; closest are `FACE_SEARCH`, `FACE_MATCH_QUERY`); `logAuditAction(input: any)` hides it; `audit.record` fails closed, so the search returns 500 after doing all the work. L122-127 + L163: only `'DISTRICT'`/`'STATE'` need a `reasonCode`; any other value (`CASE`, `X`) searches every station with no reason. `DISTRICT` is not implemented (treated as state-wide). L149 vs L195: two different result shapes (`{candidates: []}` vs `{faces: [...]}`). L35-41 and L84-106: status changes without `reviewedById`/`reviewedAt`/`decisionReason`; reject does two updates and an upsert outside a transaction. L23, L76: station check only for INSPECTOR. | fix |
| `controllers/graph.controller.ts` | 184 | Centrality, communities, link prediction, anomalies, edges | partial | L19-38: snapshot key is `(caseId, kind)` only; `topK` is sent in the event but a snapshot made with another `topK` is returned as-is. Every poll while computing sends another `analytics.compute` event (duplicate jobs). L57+63: returns `photoR2Key` (storage key) to the browser. L137-156: `callCursor`/`txnCursor` unvalidated. Otherwise consistent with the Inngest function `compute-analytics`. | fix |
| `controllers/invited-user.controller.ts` | 144 | Invite list / create / revoke / resend / change role | partial | L70-80: revoke only flips the invite row; the `if (user) { }` block is empty, so an already-activated account keeps its sessions and its role. L126-132: `role` goes unvalidated into Prisma (bad value = 500, not 400); station rule from the create schema is not re-checked; the live `User.role` is not changed. L96-119: "resend" only extends `expiresAt`; no mail is ever sent anywhere. L58, L88, L116, L140: `ipAddress` passed to `logAuditAction`, which ignores it. L136: role change logged as `INVITE_CREATE`. L48: station id not checked for existence (P2003 = 409). | fix |
| `controllers/map.controller.ts` | 42 | Zone risk scores | partial | L29-36: with `windowDays` any reader triggers a live recompute and the result is upserted into the shared cache keyed only by `(h3Index, offenseKey)` (`geospatial/zone-cache.repository.ts:24-32`): a 1-day or one-station result overwrites the global score. `jurisdiction` is not tied to the caller's station. | fix |
| `controllers/memory.controller.ts` | 70 | Chat threads, journal, facts | broken | L13, L26, L33, L49, L66: `(req as any).user!.id`; `req.user` does not exist: 5 of 6 handlers throw `TypeError` (500). L18-22: `getMessages` (the only one that runs) has no owner or case check: any logged-in user reads any thread by id. L11-16, L31-45, L64-69: no case-access check (routes have no `caseResolver`). L58: plain `Error` = 500 for an unknown action. L67: "journal" is `searchJournal(caseId, '', 100)`. L4: `exportCaseMemory` imported, unused. Called `memory/memory-erasure.service.ts:36-43` logs action `'DELETE'` with no `resourceType`: not in the enum, would throw after the messages are already redacted. | rewrite |
| `controllers/money.controller.ts` | 90 | Money trail, mule score, UPI graph, watch list | partial | Unreachable: `money:read` is held by nobody (B1). L19-27, L39-46, L57-64, L79-86: audit events carry no `userId`. No case-access check (routes have no `caseResolver`). L17-27: audit after the query, and through the dropped read channel (X-4). | fix |
| `controllers/nl-query.controller.ts` | 124 | NL query, chat with optional file, resume after approval | partial | L10-34: no case-access check although the route comment says "case access checked in controller"; `rag/workflow.ts:149-268` has none either: any role with `graph:read` can query any `caseId`. L18-22: both branches identical; `crossCase` unused. L11, L94: destructuring `req.body` throws when there is no JSON body. L46-66: `bb.on('finish', resolve)` fires when parsing ends, but `ingest(...).then(ev => evidenceFileId = ev.id)` finishes later (S3 upload + DB): `evidenceFileId` is normally still `undefined` at L73, the attached file is uploaded but ignored by the chat, and a later ingest error is swallowed. L52-59: the file is stored in `fields.caseId` before any case check. L68-80: client-chosen `threadId`; `submitChatQuery` loads that thread's messages with no owner check (`rag/workflow.ts:160-161`). L40: JSON request makes `busboy()` throw = 500. L108-110: only the submitter may resume, and the route needs `graph:approveWrite` (SUPERVISOR only): a proposal made by an INSPECTOR can never be approved, a SUPERVISOR can only approve his own. | fix |
| `controllers/nl-query.controller.test.ts` | 31 | Tests | dead | All three tests are `expect(true).toBe(true)`. L8 mocks `../nl-query/query-graph.service.js`, a file that does not exist. | delete or rewrite |
| `controllers/people.controller.ts` | 43 | Person profile | partial | L9-15: no `policeStationId` (same SUPERVISOR scope bug). L22-36: only `caseLinks` is filtered by case scope; the person row, all ownership claims (phones, vehicles, bank accounts), all associates and `mergedBy` (full `User` rows) are returned to anyone with `person:read` for any person id. Correct: 404 when the caller has no visible case link; `select` only needed user fields. | fix |
| `controllers/police-station.controller.ts` | 56 | Station CRUD | partial | Code is fine. Unreachable: routes ask `policeStation:read`/`write`, the matrix only has `manage` (B1). L53: hard delete. | keep (fix RBAC) |
| `controllers/preferences.controller.ts` | 48 | User preferences, saved playbooks | broken | L8, L14, L31, L37: `(req as any).user!.id`: all four handlers throw (500). L40: `steps: z.any()`. | fix |
| `controllers/semantic-search.controller.ts` | 21 | Semantic search inside one case | working | Case access is done by the route's `caseResolver`. | keep |
| `controllers/warrant.controller.ts` | 323 | Warrant request / approve / reject / revoke / list | partial | L51-56: comment says "belongs to the requester station", no such check: any INSPECTOR can request a warrant for any case. L87-205: approver's station/case never checked; five separate writes, not one transaction (L113-135 status, L153-163 anchor, L167-176 `warrantAccess`, L179-188 ledger grant with `.catch(() => {})`): a failure in the middle leaves `APPROVED` with no `WarrantAccess`. Expiry not checked at approval. L141, L273: `require('crypto')` in an ES module (works under Bun only) while `createHash` is imported at L2 and unused. L225: rejection stored in the `revoked*` columns. L71-81 etc.: `logAuditAction` ignores `caseId`, `outcome`, `actorType`, `requestId` (X-5). L305-324: list has no case scope and casts `status` unvalidated; and the route is 403 for everyone (`warrant:read`, B1). | fix |

#### routes/

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `routes/index.ts` | 92 | Mounts all routers | partial | L79-80: `memoryRouter` and `preferencesRouter` are mounted at `/api` and both start with `router.use(requireAuth)` (`memory.routes.ts:9`, `preferences.routes.ts:8`). Every request that reaches L79 passes through `requireAuth`: (a) the signed webhook `POST /api/insider/admin/personnel-events` (L90) can never be called without a user session; (b) unknown `/api/*` paths answer 401, not 404; (c) every router mounted after L79 runs `requireAuth` (a DB session lookup) three times. L46: export named `crossScopeSearchRouter2`. `/metrics`, `/api/auth/{*any}`, `/api/inngest` are defined in `app.ts`, against PATTERNS.md §2. No path-syntax errors: the only wildcard is `app.ts:60` `/api/auth/{*any}`, valid for Express 5. | fix (mount memory/preferences on real prefixes; put the webhook before them) |
| `routes/access.routes.ts` | 212 | Inquiries, cross-scope search, access requests, grants | partial | L61: search budget is consumed before the assignment check at L64-69. L61: client `inquiryId` is used without checking it belongs to the caller (`access/preliminary-inquiry.service.ts:61-83`). L73-79: the "cross-scope" search calls `searchCaseNarrative(body.linkedCaseId, …)`, namespace `case:<linkedCaseId>`: it only searches the caller's own case, so the feature returns nothing cross-scope. L128-141: `box=inbox` for any role other than a SUPERVISOR with a station has no filter: every pending request of every station with requester names and file names. L128: `where: Record<string, unknown>` is not type-checked. L144-146: bad `box` = 403 (should be 400). L162-164: decide needs `accessRequest:write`; ADMIN's `approve` grant in the matrix is useless. L1-11: header documents `/api/access-grants/*`, real paths are `/api/access-requests/grants/*`. No `withAudit`. | fix |
| `routes/audit.routes.ts` | 152 | Audit stats, SSE tail, list, chain verify | broken | L68-87 + `audit/audit.service.ts:115-130`: rows contain `seq BigInt` (`audit.prisma:95`): `res.json` throws = 500 as soon as one audit row exists. L48: `JSON.stringify(newLogs)` throws the same error inside the `try`, it is only `console.error`'d (L53): the SSE stream never delivers an event. L42-43: `desc` + `take 5` loses events when more than 5 arrive in 2 s. L62: filter enum `CREATE, UPDATE, DELETE, SEARCH, EXPORT, LOGIN, LOGOUT, READ`; `CREATE`/`UPDATE`/`DELETE` are not in `enum AuditAction` (Prisma error = 500) and none of the ~55 real actions can be filtered; L79 `as any`. L89-152: nothing in the code base ever writes `prevHash`/`entryHash` (`audit.service.ts:31-48` creates rows with the defaults `null` / `''`; no DB trigger in `prisma/migrations`): the first row fails `prevHash !== 'GENESIS'`, so verify always reports INVALID; then L147 serialises `seq` BigInt and throws. L104: loads the whole table. L95-96, L102: unused imports. L147: raw `res.status().json`. `/tail` has no `withAudit`. | rewrite |
| `routes/case-export.routes.ts` | 35 | Start a case export | broken | L19: `requirePermission('case','export')` without `caseResolver`, and `createCaseExport` does no check: a SUPERVISOR can export any case of any station, including RESTRICTED. L17: `withAudit('EXPORT')` runs before the permission check and records SUCCESS. L28: `filters` unvalidated. L30: the whole ZIP is built inside the request; and the service always fails (see `case-export.service.ts`). No route to list or download a finished export. | fix |
| `routes/case.routes.ts` | 48 | Case CRUD routes | partial | Chains are complete (auth, permission, case resolver on `:id`). `withAudit` runs before `requirePermission` on every route (X-5). L44: archive audited as `CASE_DELETE`. | keep (reorder audit) |
| `routes/cdr.routes.ts` | 34 | CDR routes | broken | L16: `requirePermission('cdr','read')` for the whole router: no role has `cdr` (B1): all 12 routes answer 403 to everybody. L34: `cdr:write` same. No `withAudit` (controller audits itself). | fix |
| `routes/dashboard.routes.ts` | 11 | Dashboard summary | partial | L9: no `requirePermission` (intended), no `asyncHandler` (controller wraps itself). L4: unused import. Default export, others are named. Handler returns a wrong envelope (see dashboard controller). | keep |
| `routes/dlp.routes.ts` | 140 | Tripwires, budget, devices, watermark trace | partial | L129-139: handler expects a raw `Buffer` body; the app only installs `express.json` and `express.urlencoded` (`app.ts:62-63`): `req.body` is `undefined` for `image/png`, so the route always answers 400. Correct: `express.raw({ type: ['image/png','image/jpeg'], limit })` on this route or multer. L1-12: header documents `/api/tripwires`, real path is `/api/dlp/tripwires`. L64-65: `stationId` unvalidated. L76, L123: `noContent` sends 200 with a body. No `withAudit`. Resources `dlpBudget`, `device` exist in the policy types and are never used. | fix |
| `routes/entity-resolution.routes.ts` | 56 | ER routes | partial | L19-23: `GET /candidates/:id` has no `caseResolver` (the resolver exists at L25-32). L46-50 bulk reject, L52-56 undo: no case check; undo should ask `entityResolution:unmerge`. L35 etc.: `withAudit('WRITE')` only tags the request; success is never recorded (X-5). | fix |
| `routes/erasure.routes.ts` | 28 | Erasure request / approve / execute | broken | L12, L19, L25: all three need `system:config` (ADMIN only), but `ops/erasure.service.ts:34-59` needs one SUPERVISOR approval and one ADMIN approval to reach `APPROVED_FULL`, and `executeErasure` (L62-67) needs `APPROVED_FULL`: the flow can never complete. L13: `const { caseId, reason } = req.body` with no validation; throws when there is no body. No `withAudit`. `requireStepUpMfa` is a no-op for users without 2FA (`middleware/mfa.middleware.ts:16`). | fix |
| `routes/evidence.routes.ts` | 149 | Evidence routes | partial | L92-95: `POST /:id/verify` has no permission and no access check. L68-90: no `requirePermission`; access is checked in the controller (details, viewer, download) or by token (tile). L12: `uploadSingleFile` imported, unused. L100-104, L115-119, L130-134, L142-146: the same resolver copy-pasted four times with a dynamic `import`. L106-109, L121-124: dynamic import of a controller that is already imported statically. L53: `withAudit` before the rate limiter and permission. | fix |
| `routes/face-recognition.routes.ts` | 41 | Face confirm / reject / search | partial | L37-41: no `withAudit`; `upload.single('image')` (10 MB in memory) runs before the permission check; permission is `case:read` although the matrix defines `face:search`: ANALYST, FORENSIC_EXPERT and ADMIN may run biometric search. L33: import in the middle of the file. | fix |
| `routes/graph.routes.ts` | 29 | Graph analytics routes | working | Auth + `graph:read` + case resolver on all five. | keep |
| `routes/health.routes.ts` | 85 | `/healthz`, `/readyz` | partial | L53: `S3Client` built without `forcePathStyle` (the real client uses `env.S3_FORCE_PATH_STYLE`, `storage/object-store.ts:10`): against MinIO the bucket is resolved as a host name and `/readyz` reports `object_store` as failed although storage works **(not run)**. L32-82: unauthenticated; returns raw error messages of Postgres, Neo4j, S3, Pinecone, Inngest; builds new S3 and Pinecone clients and makes 5 outbound calls on every hit. L1: unused `withAudit`. L8-15: header comment is stale. | fix |
| `routes/insider.routes.ts` | 84 | HR webhook, notice acknowledgement, heatmap, alerts | broken | L41, L62: `(req as any).user!.id`: `/acknowledge-notice` and `/heatmap` throw (500). L63: action `'SYSTEM_CONFIG_CHANGE' as any` is not in `enum AuditAction`. L16-34: webhook is unreachable without a session (see `routes/index.ts`); L24: HMAC is computed over `JSON.stringify(req.body)`, not the raw bytes that were signed; `insider/jml.service.ts:23-27` accepts every request when `JML_WEBHOOK_SECRET` is unset (it is optional in `env.ts:233`) and L29 compares with `===`. Net effect today: any logged-in user of any role can post a personnel event that deletes another user's sessions and bans him (`jml.service.ts:45-70`). L78: comment "returning mock alerts". No `withAudit`. | rewrite |
| `routes/invited-user.routes.ts` | 79 | Invite routes | working | L32, L43, L53, L64, L74: `withAudit` is placed before `requireAuth`. L64, L74: revoke/resend audited as `INVITE_CREATE`. | keep (reorder) |
| `routes/ledger.routes.ts` | 91 | Proxy to the ledger service | partial | L73: `req.body as Record<string,string>` then destructure: throws when there is no body; no validation. L38, L76: `req.params.id` / `resourceId` placed unencoded into the internal URL. L41-43: 404 from the ledger becomes 200 with `data: null`. L27, L45, L62: plain `Error` = 500 (PATTERNS §5). | fix |
| `routes/map.routes.ts` | 24 | Map zones | working | L10: comment "every role has map: ['all']" is false (FORENSIC_EXPERT and AUDIT_LOGGER have none). | keep |
| `routes/me.routes.ts` | 34 | Own permission list | working | No `withAudit` (fine). | keep |
| `routes/memory.routes.ts` | 18 | Memory routes | broken | L11-13, L18: no `caseResolver`. L13, L18: `case:write` is held by nobody: both fact routes are 403 for everyone. L15-16: no permission at all. Handlers crash (see controller). Mounted at `/api` (see `routes/index.ts`). No `withAudit`. | fix |
| `routes/money.routes.ts` | 34 | Money routes | broken | L13, L19, L25: `money:read`: nobody (B1). L31-32: `requireWarrant` reads `req.params.caseId` (`auth/rbac.middleware.ts:88-91`) but this router is mounted on `/api/cases/:id/money` (`routes/index.ts:63`): the warrant is checked against `req.body.caseId`, a value the client chooses, while the data comes from `:id`. A warrant for case A exports the watch list of case B. No `caseResolver`. No `withAudit`. | fix (mount with `:caseId`) |
| `routes/nl-query.routes.ts` | 30 | NL query routes | partial | L13, L19, L26: comments promise case checks "in controller"; only resume has one. L7: unused import. | fix |
| `routes/offence.routes.ts` | 21 | Offence search | broken | L15: `offence:read`: nobody (B1): always 403. Offence codes are reference data; `requireAuth` is enough. | fix |
| `routes/people.routes.ts` | 16 | Person profile | partial | No case resolver; controller leaks (see controller). | fix |
| `routes/police-station.routes.ts` | 42 | Station routes | broken | L20, L25, L30, L35, L40: `policeStation:read`/`write`: nobody (B1): all five are 403, so no station can be created or listed (needed for invites and case creation). | fix |
| `routes/preferences.routes.ts` | 14 | Preferences routes | broken | Router is fine; all four handlers crash (controller). Mounted at `/api` with `router.use(requireAuth)` (see `routes/index.ts`). No `withAudit`. | fix |
| `routes/semantic-search.routes.ts` | 20 | Semantic search | working | Resolver returns `undefined` without `caseId`; the controller then rejects with 400. | keep |
| `routes/unmask.routes.ts` | 17 | Unmask a protected person | broken | L15: `person:viewSensitive`: nobody (B1). Also `sensitive/unmask.controller.ts:44-50` stores the unmasked ids on `req.session`, an object rebuilt on every request by `requireAuth`: the unmask never lasts beyond that one response. | fix |
| `routes/warrant.routes.ts` | 44 | Warrant routes | partial | L15: `warrant:read`: nobody (B1): `GET /api/warrants` is 403 for everyone. L27-45: no case/station scoping. L42: revoke asks `approve`, the matrix has `revoke`. L21: request audited as `WARRANT_ESCALATION`, twice (route + controller). | fix |

#### services/, repositories/

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `services/entity-resolution.service.ts` | 158 | Create persons from extracted names, propose merge candidates | partial | L82-93: raw SQL uses the trigram operator `%`. `pg_trgm` is only created in `server/prisma/trgm.sql`, a file no migration, script, Dockerfile or compose file runs: on a fresh database this query fails with "operator does not exist" and the `link-entities` pipeline step fails. L47-154: one interactive transaction per name with a `count` per candidate inside (N+1; default 5 s transaction timeout). L3, L5: `isPhoneticMatch`, `getIndianNameVariantScore` imported, unused. L31: `evidenceFileId` parameter unused. L66: role is always `ASSOCIATE`. L143, L147: `as any` on enum values (values are valid today). | fix |
| `services/entity-resolution.service.test.ts` | 160 | Tests | dead | L13: `describe.skip`. Tests would wipe real tables (L18-22). L40-47: swallows schema drift and falls back to a mock case. | rewrite |
| `services/face-processing.service.ts` | 122 | Detect faces in an evidence image, store, match | broken | L6, L34-41: same `form-data` + `fetch` defect as the face controller (no boundary header) **(not run)**. L35: every file is sent as `image.jpg` / `image/jpeg`; `fileName` unused. L69: `pineconeSyncedAt` set before the vector upsert at L74. L55-80: rows and vectors written one by one with no rollback. L89-94: matching runs as role `'INSPECTOR'`. | fix |
| `services/face-processing.service.test.ts` | 122 | Tests | partial | L1: `@ts-nocheck`. `fetch` is mocked, so the multipart defect cannot be seen. | keep (extend) |
| `repositories/base.repository.ts` | 74 | Generic CRUD + pagination | working | L23: delegate is `any`, so nothing is type-checked through it. | keep |
| `repositories/case.repository.ts` | 20 | Case repository | working | L4, L7: typed with the Zod `Case` type (no `firYear`, `legalHold`, `classification`): forces `as any` in the controller. Use the Prisma `Case` model type. | fix |
| `repositories/evidence-file.repository.ts` | 8 | Named evidence-file, holds one `case` lookup | partial | Misnamed: contains no evidence query. All evidence queries are written inline in controllers. | fix or delete |
| `repositories/invited-user.repository.ts` | 61 | Invite list + create | working | The header says controllers never call `prisma.invitedUser` directly; the controller does it at L70, L101, L105, L129. L42: needless dynamic import of `env`. | keep |
| `repositories/narrative-embedding.repository.ts` | 91 | Narrative chunk rows | working | L75: mojibake in a comment only. | keep |
| `repositories/police-station.repository.ts` | 18 | Station repository | working | — | keep |

#### openapi/, dashboard/, evidence/, storage/, export/, case-export/, offence/, jobs/, docs

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `openapi/registry.ts` | 947 | OpenAPI path registry | partial | 104 operations, generated as a skeleton: every response schema is `z.any()`; every POST is declared `201` (many return 200 or 202); multipart uploads, PNG tiles, file download and the SSE stream are declared as JSON. L125, L134: `GET /api/cases` and `GET /api/cases/{id}` declare `updateCaseBodySchema` as the query. 11 real routes missing: `/healthz`, `/readyz`, `/api/dashboard/summary`, 5 × `/api/invited-users`, `/api/inquiries`, `/api/search/cross-scope`, `/api/watermark/trace`. L3, L5, L8: imported schemas never used (station, dashboard, offence). | rewrite |
| `openapi/generate-spec.ts` | 25 | Writes `openapi.json` | working | Not wired to any `package.json` script. Runs on import. | keep (add script) |
| `openapi/route-registry.test.ts` | 21 | Test | partial | L19: only asserts "more than 100 paths"; never compares with the Express routes it builds at L8-9. | rewrite |
| `openapi/setup.ts` | 4 | `extendZodWithOpenApi` | working | Called again in `dashboard/dashboard.schemas.ts:3`. | keep |
| `server/openapi.json` | 3531 | Generated spec | partial | 92 paths / 104 operations, `components.schemas` empty. Same gaps as the registry. | regenerate after fix |
| `dashboard/dashboard.controller.ts` | 28 | Dashboard handler | broken | L27: `AppResponse.ok(res, summary)`; the signature is `ok(res, message, data)` (`types/app-response.ts:26`): the client receives `{ success: true, message: {…summary…}, data: null }`. Compiles only because `getSummary` returns `any`. Correct: `AppResponse.ok(res, 'Dashboard summary', summary)`. L9: wrapped in `asyncHandler` inside the controller (PATTERNS §3). L12: missing role defaults to `'INSPECTOR'`. | fix |
| `dashboard/dashboard.schemas.ts` | 127 | Scope enum + response schemas | partial | L7-127: response schemas are used nowhere (no validation, not in OpenAPI) and do not match the service output (e.g. L24 `expiresAt` optional date vs the SLA date the service sends). | fix or delete the unused part |
| `dashboard/dashboard.service.ts` | 169 | Builds the per-role summary | partial | `scope` is ignored in all four builders. Inspector: L62-64 counts evidence of **all** cases of all stations; L78 readiness is 0 or 100; L88, L94 fixed `0` / `[]`; L43 only `OPEN` cases. Supervisor: L100-101 station id read, never used; L103-110 requests and case counts are org-wide; L125 urgency fixed `ROUTINE`; L124 ignores `slaDueAt`; L129-131 fixed values. Audit: L145-147 `auditChainIntact: true` and "last verified: now" are hard-coded (false statement, see `audit.routes.ts`); L149, L151 fixed. Admin: L161-165 everything except the user count is canned (`HEALTHY`, backup `SUCCESS` "now", MFA 0). L30-32: ANALYST / FORENSIC_EXPERT get the inspector view. L4: unbounded in-memory cache. | rewrite |
| `dashboard/dashboard.test.ts` | 69 | Tests | partial | Replaces Prisma delegates by assignment (L14-20, includes a model `evidence` that does not exist); asserts the canned values. | rewrite with service |
| `evidence/evidence-intake.service.ts` | 267 | Stream intake: sniff type, hash, virus scan, S3 upload, DB row, outbox | broken | L110-126 + L158-161: for a file smaller than 4100 bytes the peek promise resolves on `end`; `stream.unshift()` after `end` is an error in Node streams (and a no-op on an auto-destroyed stream); the `data`/`end` listeners added at L170-182 never fire, `s3UploadStream` never ends: the upload fails or hangs. Every small CSV, text or image is affected **(not run)**. L147-149: declared type must equal the sniffed type; `.doc`/`.xls` (sniffed `application/x-cfb`), `.docx`/`.xlsx` when the 4100-byte head is not enough (sniffed `application/zip`), and CSV sent by Windows browsers as `application/vnd.ms-excel` are all rejected as "type spoofing". L170-176: `write()` return values ignored (no back-pressure), no size limit: a slow S3 buffers the whole file in memory. L167, L175 + L45-47: `clamAvStream` receives every chunk but is never read when `CLAMAV_HOST` is unset: a second full copy of each file sits in memory. L69-72: scan errors resolve as "not infected" (fail open). L215-223: the object is uploaded before the duplicate check; duplicates leave orphan objects. L226-240: quarantined files stay under the normal key. L241: `sourceType` is always `null` in practice (X-7); `suggestedSourceType` (L200-211) is never used by anything. L27, L41: SVG accepted. L18: `user: any`. No ledger anchor and no audit row at intake. | rewrite |
| `evidence/evidence-intake.test.ts` | 113 | Tests | partial | L59-62 placeholder; L64-81 no assertion; L107-109 success is also declared on failure. The small-file path is not covered. | rewrite |
| `storage/object-store.ts` | 66 | S3 client: upload, download, presign | partial | L30: `ServerSideEncryption: 'AES256'` on every upload; the bundled MinIO (`docker-compose.yml:136-146`) has no KMS configured, and MinIO refuses SSE-S3 without KMS: uploads in the shipped compose setup are expected to fail **(not run)**. Make it an env switch. L53-60: `getPresignedDownloadUrl` has no caller (dead; also against the "no presigned URL" rule). L1: `PutObjectCommand` unused. L61-66: whole object in memory. Client options (endpoint, region, path style, credentials) and the `lib-storage` `Upload` usage are correct for SDK v3. | fix |
| `export/templates/README.md` | 19 | Notes for certificate templates | dead | No code reads this folder. | keep as docs or delete |
| `export/templates/bank-freeze-letter.template.txt` | 19 | Letter template | dead | Not referenced by any `.ts` file. | wire or delete |
| `export/templates/certificate-part-a.template.txt` | 15 | BSA s.63 certificate, part A | dead | Placeholder `[STATUTORY_TEXT_PLACEHOLDER]`; not referenced. | wire or delete |
| `export/templates/certificate-part-b.template.txt` | 15 | BSA s.63 certificate, part B | dead | Same. | wire or delete |
| `case-export/case-export.service.ts` | 174 | Build manifest, sign, PDF, ZIP, upload, anchor | broken | L2-4 + L81: `// @ts-ignore` + `import * as archiverPkg from 'archiver'` + `(archiverPkg as any).default \|\| archiverPkg`, then `archiver('zip', …)`. Installed `archiver@8.0.0` (`server/node_modules/archiver/index.js`) is ESM with named classes `Archiver`, `ZipArchive`, `TarArchive`, `JsonArchive` and no default export: `archiver` is a module namespace object and the call throws `TypeError: archiver is not a function`. Every export ends `FAILED`. Correct: `import { ZipArchive } from 'archiver'; new ZipArchive({ zlib: { level: 9 } })`. L15-28: no access check on `caseId`. L39-46: custody log is selected with `resourceType: 'EvidenceFile'`; evidence audit rows are written with `'evidence'` (`access/access-grant.service.ts:48`, `routes/evidence.routes.ts`): the chain of custody is always empty. L99-106: a file that cannot be read is skipped with `console.error`, yet stays in the signed manifest and the export is marked done. L102: entry name is the raw original name (duplicates collide; `../` possible). L85-109: no `error` handler on the archive; `uploadPromise` can reject before it is awaited. L129: writes status `COMPLETED`; the schema comment lists `PENDING \| BUILDING \| READY \| FAILED` (`CaseExport.status`). L66: signs the manifest JSON, schema comment says "over manifestHash". Originals leave un-watermarked and outside the DLP budget. L72-74, L121-123: swallowed errors. | rewrite |
| `case-export/export-manifest.service.ts` | 56 | Manifest builder | working | L34: puts the internal `storageKey` in the manifest. | keep |
| `case-export/export-pdf.service.ts` | 48 | PDF report | working | Default PDFKit font has no Devanagari glyphs: Hindi file names print as garbage. | fix (embed a font) |
| `case-export/export-verify.service.ts` | 25 | Signature verify, QR | dead | Used only by `export.test.ts`; no route. QR points to a client page `/verify/:id`. | wire to a route or delete |
| `case-export/export.test.ts` | 26 | Test for signature verify | working | — | keep |
| `offence/offence-loader.ts` | 42 | Loads `data/offences/offences-stub.csv` at start | working | L8: path relative to `process.cwd()`. L22, L32: `act` cast without validation. Stub data only. | keep |
| `offence/offence.schemas.ts` | 9 | Query schema | working | — | keep |
| `offence/offence.service.ts` | 28 | Offence search | working | L5: `where: any`. | keep |
| `offence/offence.test.ts` | 15 | Test | working | L7: overwrites the Prisma delegate. | keep |
| `jobs/insider.jobs.ts` | 34 | Two Inngest cron jobs | working | Registered in `inngest/index.ts:27-28`. L11, L23: `step: any`. L9: all users re-scored every 5 minutes. Not run. | keep |
| `PATTERNS.md` | 334 | Coding rules | partial | Out of date: L24, L177, L195 name `lib/pinecone.ts`, `lib/r2.ts` (do not exist; real code is `storage/object-store.ts`, `providers/*`); L138, L215 `services/process-source.service.ts` (does not exist); L219 `EvidenceFile.r2ObjectKey` (field is `storageKey`); L114 `noContent` = 204 (real: 200 with body); L259 "local imports use `.ts`" (all code uses `.js`); L45, L63 "asyncHandler only in routes" and L230-232 "never call prisma in a controller" are broken by almost every controller; L327 `withStationScope` is used by no route. | rewrite after the fix |

---

### 2. Route inventory

118 HTTP entry points: 115 mounted through `registerRoutes` + 3 defined in `app.ts`.
Auth "yes" = `requireAuth` runs (router-level or per route). Routers mounted after `routes/index.ts:79` run `requireAuth` three times.
Permission "+case" = `caseResolver` given, so `requireCaseAccess` is enforced in middleware.

| Method | Path | Router file | Auth | Permission | Handler | Notes |
|---|---|---|---|---|---|---|
| GET | `/metrics` | `app.ts:29` | yes | `system:config` | `metricsHandler` | ADMIN only. Registered before `auditContextMiddleware` |
| ALL | `/api/auth/{*any}` | `app.ts:60` | no | — | better-auth `toNodeHandler` | rate limited 100 / 15 min |
| GET/POST/PUT | `/api/inngest` | `app.ts:66` | no (Inngest signing key) | — | `serve()` | `// @ts-ignore` on the mount |
| GET | `/healthz` | `health.routes.ts:28` | no | — | inline | always 200 |
| GET | `/readyz` | `health.routes.ts:32` | no | — | inline | leaks dependency errors; S3 check lacks path style |
| GET | `/api/dashboard/summary` | `dashboard.routes.ts:9` | yes | none | `getDashboardSummary` | summary lands in `message`, `data` is null |
| POST | `/api/evidence/cases/:caseId` | `evidence.routes.ts:52` | yes | `evidence:upload` +case | `uploadEvidenceCases` | small files fail; no size limit; `sourceType` never set |
| GET | `/api/evidence/cases/:caseId` | `evidence.routes.ts:60` | yes | `evidence:read` +case | `getEvidenceCases` | 500 (BigInt) once a file exists |
| GET | `/api/evidence/:id` | `evidence.routes.ts:68` | yes | none (controller: `resolveEvidenceAccess`) | `getEvidenceDetails` | always 500 (BigInt) |
| GET | `/api/evidence/:id/viewer-session` | `evidence.routes.ts:74` | yes | none (controller check) | `getViewerSession` | `totalPages` always 1 |
| GET | `/api/evidence/:id/tile/:page` | `evidence.routes.ts:80` | yes | none (viewer token) | `getTile` | PNG; needs document service |
| GET | `/api/evidence/:id/download-working-copy` | `evidence.routes.ts:86` | yes | none (controller check) | `downloadWorkingCopy` | 10/min per user; non-ASCII file name = 500 |
| POST | `/api/evidence/:id/verify` | `evidence.routes.ts:92` | yes | **none** | `verifyEvidence` | placeholder, always `verified: true`; no access check |
| POST | `/api/evidence/:id/reprocess` | `evidence.routes.ts:97` | yes | `evidence:upload` +case | `reprocessEvidence` | |
| GET | `/api/evidence/:id/timeline` | `evidence.routes.ts:112` | yes | `evidence:read` +case | `getEvidenceTimeline` | |
| POST | `/api/evidence/:id/import/preview` | `evidence.routes.ts:127` | yes | `evidence:read` +case | `importPreviewController` | always 400 (no `sourceType`) |
| POST | `/api/evidence/:id/import/commit` | `evidence.routes.ts:139` | yes | `evidence:upload` +case | `importCommitController` | always 500 (`req.user`) |
| GET | `/api/invited-users` | `invited-user.routes.ts:31` | yes | `userManagement:read` | `getInvitedUsers` | ADMIN |
| POST | `/api/invited-users` | `invited-user.routes.ts:42` | yes | `userManagement:write` | `createInvite` | no mail is sent |
| PATCH | `/api/invited-users/:id/role` | `invited-user.routes.ts:52` | yes + step-up MFA | `userManagement:write` | `updateInviteRole` | role unvalidated |
| POST | `/api/invited-users/:id/revoke` | `invited-user.routes.ts:63` | yes | `userManagement:write` | `revokeInvite` | active user not disabled |
| POST | `/api/invited-users/:id/resend` | `invited-user.routes.ts:73` | yes | `userManagement:write` | `resendInvite` | only extends expiry |
| POST | `/api/cases` | `case.routes.ts:18` | yes | `case:create` | `createCase` | creator gets no assignment |
| GET | `/api/cases` | `case.routes.ts:23` | yes | `case:read` | `getCases` | scoped by `buildCaseScope` |
| GET | `/api/cases/:id` | `case.routes.ts:28` | yes | `case:read` +case | `getCase` | |
| PATCH | `/api/cases/:id` | `case.routes.ts:35` | yes | `case:update` +case | `updateCase` | can set `status: ARCHIVED` |
| POST | `/api/cases/:id/archive` | `case.routes.ts:43` | yes | `case:archive` +case | `archiveCase` | SUPERVISOR; reason dropped |
| POST | `/api/cases/:caseId/cdr/common-numbers` | `cdr.routes.ts:18` | yes | `cdr:read` +case | `getCommonNumbers` | **403 for all roles** |
| POST | `/api/cases/:caseId/cdr/top-contacts` | `cdr.routes.ts:19` | yes | `cdr:read` +case | `getTopContacts` | 403 for all |
| POST | `/api/cases/:caseId/cdr/first-last` | `cdr.routes.ts:20` | yes | `cdr:read` +case | `getFirstLast` | 403 for all |
| POST | `/api/cases/:caseId/cdr/imei-imsi` | `cdr.routes.ts:21` | yes | `cdr:read` +case | `getImeiImsiMap` | 403 for all |
| POST | `/api/cases/:caseId/cdr/tower-dump` | `cdr.routes.ts:24` | yes | `cdr:read` +case, warrant `TOWER_DUMP` | `getTowerDump` | 403 for all |
| POST | `/api/cases/:caseId/cdr/location-trail` | `cdr.routes.ts:26` | yes | `cdr:read` +case | `getLocationTrail` | 403 for all |
| POST | `/api/cases/:caseId/cdr/conference-calls` | `cdr.routes.ts:27` | yes | `cdr:read` +case | `getConferenceCalls` | 403 for all |
| POST | `/api/cases/:caseId/cdr/follow-up-calls` | `cdr.routes.ts:28` | yes | `cdr:read` +case | `getFollowUpCalls` | 403 for all |
| POST | `/api/cases/:caseId/cdr/activity-heatmap` | `cdr.routes.ts:29` | yes | `cdr:read` +case | `getActivityHeatmap` | 403 for all |
| POST | `/api/cases/:caseId/cdr/burst-detection` | `cdr.routes.ts:30` | yes | `cdr:read` +case | `getBurstDetection` | 403 for all |
| POST | `/api/cases/:caseId/cdr/roaming-periods` | `cdr.routes.ts:31` | yes | `cdr:read` +case | `getRoamingPeriods` | 403 for all |
| POST | `/api/cases/:caseId/cdr/towers/import` | `cdr.routes.ts:34` | yes | `cdr:read` + `cdr:write` +case | `importTowerMaster` | 403 for all; CSV inside JSON, 1 MB cap |
| POST | `/api/cases/:id/money/trail` | `money.routes.ts:11` | yes | `money:read` | `moneyController.trailSearch` | **403 for all**; no case check |
| POST | `/api/cases/:id/money/mule-score` | `money.routes.ts:17` | yes | `money:read` | `moneyController.muleScore` | 403 for all |
| GET | `/api/cases/:id/money/upi-graph` | `money.routes.ts:23` | yes | `money:read` | `moneyController.upiGraph` | 403 for all |
| POST | `/api/cases/:id/money/watch-list` | `money.routes.ts:29` | yes | `case:export`, warrant `BULK_FINANCIAL_ACCESS` | `moneyController.watchList` | warrant checked on `body.caseId`, not `:id` |
| POST | `/api/cases/:id/export` | `case-export.routes.ts:16` | yes + step-up MFA | `case:export` (no case check) | inline → `createCaseExport` | always fails (archiver); any station |
| POST | `/api/police-stations` | `police-station.routes.ts:19` | yes | `policeStation:write` | `createPoliceStation` | **403 for all** |
| GET | `/api/police-stations` | `police-station.routes.ts:24` | yes | `policeStation:read` | `getPoliceStations` | 403 for all |
| GET | `/api/police-stations/:id` | `police-station.routes.ts:29` | yes | `policeStation:read` | `getPoliceStation` | 403 for all |
| PATCH | `/api/police-stations/:id` | `police-station.routes.ts:34` | yes | `policeStation:write` | `updatePoliceStation` | 403 for all |
| DELETE | `/api/police-stations/:id` | `police-station.routes.ts:39` | yes | `policeStation:write` | `deletePoliceStation` | 403 for all |
| GET | `/api/entity-resolution/candidates` | `entity-resolution.routes.ts:13` | yes | `entityResolution:read` | `listCandidates` | scoped in controller |
| GET | `/api/entity-resolution/candidates/:id` | `entity-resolution.routes.ts:19` | yes | `entityResolution:read` (no case check) | `getCandidate` | reads any candidate |
| POST | `/api/entity-resolution/candidates/:id/confirm` | `entity-resolution.routes.ts:34` | yes | `entityResolution:decide` +case | `confirmCandidate` | 500 without JSON body |
| POST | `/api/entity-resolution/candidates/:id/reject` | `entity-resolution.routes.ts:40` | yes | `entityResolution:decide` +case | `rejectCandidate` | 500 without JSON body |
| POST | `/api/entity-resolution/candidates/bulk-reject` | `entity-resolution.routes.ts:46` | yes | `entityResolution:decide` (no case check) | `bulkReject` | any case |
| POST | `/api/entity-resolution/merges/:id/undo` | `entity-resolution.routes.ts:52` | yes | `entityResolution:decide` (no case check) | `undoMerge` | does not restore links |
| GET | `/api/people/:id` | `people.routes.ts:12` | yes | `person:read` (no case check) | `getPersonProfile` | full profile of any person |
| POST | `/api/faces/:id/confirm` | `face-recognition.routes.ts:23` | yes | `face:decide` +case | `confirmFaceMatch` | |
| POST | `/api/faces/:id/reject` | `face-recognition.routes.ts:28` | yes | `face:decide` +case | `rejectFaceMatch` | |
| POST | `/api/faces/search` | `face-recognition.routes.ts:37` | yes | `case:read` | `searchFaces` | broken multipart to Python; invalid audit action = 500; no `withAudit` |
| GET | `/api/graph/:caseId/centrality` | `graph.routes.ts:20` | yes | `graph:read` +case | `getCentrality` | 202 while computing |
| GET | `/api/graph/:caseId/communities` | `graph.routes.ts:22` | yes | `graph:read` +case | `getCommunities` | |
| GET | `/api/graph/:caseId/link-predictions` | `graph.routes.ts:24` | yes | `graph:read` +case | `getLinkPredictions` | `topK` not in cache key |
| GET | `/api/graph/:caseId/anomalies` | `graph.routes.ts:26` | yes | `graph:read` +case | `getAnomalies` | |
| GET | `/api/graph/:caseId/edges` | `graph.routes.ts:28` | yes | `graph:read` +case | `getEdges` | |
| GET | `/api/map/zones` | `map.routes.ts:21` | yes | `map:read` | `getMapZones` | `windowDays` overwrites shared cache |
| POST | `/api/nl-query` | `nl-query.routes.ts:14` | yes | `graph:read` (no case check) | `handleNlQuery` | any case |
| POST | `/api/nl-query/chat` | `nl-query.routes.ts:20` | yes | `graph:proposeWrite` (no case check) | `handleChatQuery` | multipart only; attached file is lost by a race |
| POST | `/api/nl-query/chat/:threadId/resume` | `nl-query.routes.ts:27` | yes | `graph:approveWrite` | `handleResumeQuery` | only the submitter, only SUPERVISOR |
| GET | `/api/semantic-search` | `semantic-search.routes.ts:13` | yes | `graph:read` +case (query `caseId`) | `handleSemanticSearch` | |
| GET | `/api/audit/stats` | `audit.routes.ts:16` | yes | `auditLog:read` | inline → `getAuditStats` | |
| GET | `/api/audit/tail` | `audit.routes.ts:26` | yes | `auditLog:read` | inline (SSE) | never emits (BigInt) |
| GET | `/api/audit` | `audit.routes.ts:68` | yes | `auditLog:read` | inline → `getAuditLogs` | 500 (BigInt); filter enum wrong |
| GET | `/api/audit/verify` | `audit.routes.ts:89` | yes | `auditLog:read` | inline | always "invalid" then 500; hash chain is never written |
| GET | `/api/ledger/tx-history` | `ledger.routes.ts:17` | yes | `audit:verify` | inline proxy | |
| GET | `/api/ledger/proof/:id` | `ledger.routes.ts:34` | yes | `evidence:verify` | inline proxy | id unencoded in internal URL |
| GET | `/api/ledger/verify-chain` | `ledger.routes.ts:52` | yes | `audit:verify` | inline proxy | |
| POST | `/api/ledger/verify-hash` | `ledger.routes.ts:69` | yes | `evidence:verify` | inline | no body validation |
| GET | `/api/warrants` | `warrant.routes.ts:13` | yes | `warrant:read` | `listWarrants` | **403 for all**; no scoping |
| POST | `/api/warrants` | `warrant.routes.ts:20` | yes | `warrant:request` | `requestWarrant` | any case |
| POST | `/api/warrants/:id/approve` | `warrant.routes.ts:27` | yes | `warrant:approve` | `approveWarrant` | any station; not transactional |
| POST | `/api/warrants/:id/reject` | `warrant.routes.ts:34` | yes | `warrant:approve` | `rejectWarrant` | |
| POST | `/api/warrants/:id/revoke` | `warrant.routes.ts:41` | yes | `warrant:approve` | `revokeWarrant` | |
| POST | `/api/unmask` | `unmask.routes.ts:12` | yes + step-up MFA | `person:viewSensitive` | `unmaskController.unmaskPerson` | **403 for all**; unmask not persisted |
| GET | `/api/offences` | `offence.routes.ts:13` | yes | `offence:read` | inline → `searchOffences` | **403 for all** |
| POST | `/api/erasure/request` | `erasure.routes.ts:12` | yes + step-up MFA | `system:config` | inline → `requestErasure` | body unvalidated |
| POST | `/api/erasure/:id/approve` | `erasure.routes.ts:19` | yes + step-up MFA | `system:config` | inline → `approveErasure` | SUPERVISOR approval impossible |
| POST | `/api/erasure/:id/execute` | `erasure.routes.ts:25` | yes + step-up MFA | `system:config` | inline → `executeErasure` | always 400 (never fully approved) |
| GET | `/api/cases/:caseId/threads` | `memory.routes.ts:11` | yes | `case:read` (no case check) | `MemoryController.listThreads` | 500 (`req.user`) |
| GET | `/api/cases/:caseId/journal` | `memory.routes.ts:12` | yes | `case:read` (no case check) | `MemoryController.getJournal` | 500 |
| POST | `/api/cases/:caseId/facts` | `memory.routes.ts:13` | yes | `case:write` | `MemoryController.addFact` | 403 for all, then 500 |
| GET | `/api/threads/:id/messages` | `memory.routes.ts:15` | yes | **none** | `MemoryController.getMessages` | any user reads any thread |
| DELETE | `/api/threads/:id` | `memory.routes.ts:16` | yes | none | `MemoryController.deleteThread` | 500 |
| POST | `/api/facts/:id/:action` | `memory.routes.ts:18` | yes | `case:write` | `MemoryController.updateFactStatus` | 403 for all, then 500 |
| GET | `/api/me/preferences` | `preferences.routes.ts:10` | yes | none | `PreferencesController.getPreferences` | 500 (`req.user`) |
| PUT | `/api/me/preferences` | `preferences.routes.ts:11` | yes | none | `PreferencesController.updatePreferences` | 500 |
| GET | `/api/playbooks` | `preferences.routes.ts:13` | yes | none | `PreferencesController.listPlaybooks` | 500 |
| POST | `/api/playbooks` | `preferences.routes.ts:14` | yes | none | `PreferencesController.createPlaybook` | 500 |
| GET | `/api/me/permissions` | `me.routes.ts:10` | yes | none | inline | works |
| POST | `/api/inquiries` | `access.routes.ts:42` | yes | `accessRequest:write` | inline → `createInquiry` | not in OpenAPI |
| POST | `/api/search/cross-scope` | `access.routes.ts:54` | yes | `crossCaseSearch:read` | inline | only searches the caller's own case; not in OpenAPI |
| POST | `/api/access-requests` | `access.routes.ts:111` | yes | `accessRequest:write` | inline → `createAccessRequest` | |
| GET | `/api/access-requests` | `access.routes.ts:121` | yes | `accessRequest:read` | inline | `box=inbox` unfiltered for most roles |
| POST | `/api/access-requests/:id/items/:itemId/decide` | `access.routes.ts:162` | yes + step-up MFA | `accessRequest:write` | inline → `decideItem` | |
| POST | `/api/access-requests/:id/withdraw` | `access.routes.ts:175` | yes | `accessRequest:write` | inline → `withdrawRequest` | |
| GET | `/api/access-requests/grants/mine` | `access.routes.ts:186` | yes | `accessRequest:read` | inline | |
| DELETE | `/api/access-requests/grants/:id` | `access.routes.ts:205` | yes | `accessRequest:write` | inline → `revokeGrant` | |
| POST | `/api/dlp/tripwires` | `dlp.routes.ts:42` | yes | `tripwire:write` | inline → `createTripwire` | AUDIT_LOGGER |
| GET | `/api/dlp/tripwires` | `dlp.routes.ts:61` | yes | `tripwire:read` | inline → `getTripwireStats` | needs `stationId` |
| DELETE | `/api/dlp/tripwires/:id` | `dlp.routes.ts:71` | yes | `tripwire:manage` | inline → `deactivateTripwire` | |
| GET | `/api/dlp/budget` | `dlp.routes.ts:82` | yes | none | inline → `getBudgetStatus` | |
| GET | `/api/dlp/devices` | `dlp.routes.ts:97` | yes | none | inline → `listDevices` | |
| POST | `/api/dlp/devices` | `dlp.routes.ts:105` | yes | none | inline → `registerDevice` | |
| DELETE | `/api/dlp/devices/:id` | `dlp.routes.ts:119` | yes | none | inline → `removeDevice` | |
| POST | `/api/watermark/trace` | `dlp.routes.ts:129` | yes | `tripwire:read` | inline → `traceWatermark` | always 400 (no raw body parser); not in OpenAPI |
| POST | `/api/insider/admin/personnel-events` | `insider.routes.ts:16` | **yes, by accident** (mount order) + HMAC | none | inline → `JmlService.processPersonnelEvent` | HR system cannot call it; any logged-in user can when the secret is unset |
| POST | `/api/insider/acknowledge-notice` | `insider.routes.ts:37` | yes | none | inline | 500 (`req.user`) |
| GET | `/api/insider/heatmap` | `insider.routes.ts:51` | yes | `insider:manage` | inline | 500 (`req.user`) |
| GET | `/api/insider/alerts` | `insider.routes.ts:73` | yes | `insider:manage` | inline | returns open insider cases |

Checks asked for:
- Router files and handlers that do not exist: none. Every import in `routes/index.ts` resolves and every handler name exists.
- Handlers never mounted: none in `controllers/`. Dead exports: `getPresignedDownloadUrl`, `verifyExportSignature`, `generateVerificationQr`, `uploadSingleFile` (imported twice, used nowhere), `validations/evidence.validation.ts` (no importer).
- Duplicate or conflicting mounts: `/api/cases` is mounted twice (`caseRouter` L61, `caseExportRouter` L64) and `/api` twice (L79, L80); no path collides, but see the mount-order defect.
- Express 5 path syntax: no error.
- Route order: no shadowing found (`/candidates/bulk-reject` vs `/candidates/:id/...` differ in segment count; `/grants/mine` is GET-only against `POST /:id/withdraw`).

---

### 3. Cross-module mismatches

- **X-1 RBAC matrix vs routes.** Resources `cdr`, `money`, `offence` have no grant for any role; `policeStation` only has `manage`; `warrant` has no `read`; `person` has no `viewSensitive`; `case` has no `write` (`auth/policy/matrix.ts:14-100`, `auth/policy/index.ts:24-40`). 25 routes are 403 for every role: 12 CDR, 3 money, 5 police stations, `GET /api/warrants`, `/api/unmask`, `/api/offences`, 2 memory fact routes. The money watch-list is reachable only by SUPERVISOR. In the other direction, grants `face:search`, `entityResolution:unmerge`, `warrant:revoke`, `caseExport`, `graphWrite`, `faceMatch`, `accessGrant`, `inquiry`, `memory:*`, ADMIN `accessRequest:approve` are asked by no route.
- **X-2 `req.user` vs `req.session.user`.** `requireAuth` sets only `req.session` (`middleware/require-auth.middleware.ts:27`). 12 call sites read `(req as any).user!.id`: `memory.controller.ts:13,26,33,49,66`, `preferences.controller.ts:8,14,31,37`, `evidence.controller.ts:365`, `insider.routes.ts:41,62`.
- **X-3 BigInt in JSON.** `EvidenceFile.sizeBytes`, `AuditLog.seq`, `DownloadReceipt.sizeBytes`, `DownloadBudget.bytesCount`, `LedgerAnchor.ledgerSeq` are `BigInt`; nothing converts them before `res.json`. Hits `evidence.controller.ts:101,124`, `audit.routes.ts:48,85,147`.
- **X-4 Read audit goes nowhere.** `audit.recordRead` sends the Inngest event `audit/log.read` (`audit/audit.service.ts:56-70`); no function in `inngest/index.ts` listens to it. Every read-type audit (`READ`, `GRAPH_QUERY`, `NL_QUERY`, `RAG_QUERY`, `SEARCH`, `EXPORT` via `withAudit`; `CDR_QUERY`, `MONEY_TRAIL_QUERY` from controllers) is never written to `audit_log`. When Inngest is down, awaited calls (`cdr.controller.ts:50`, `money.controller.ts:19`) turn into 500.
- **X-5 Audit middleware semantics.** `withAudit` (`middleware/audit.middleware.ts:27-40`) records a read as `SUCCESS` before `requirePermission` runs (and before `requireAuth` in `invited-user.routes.ts`); for write actions it only tags the request, and only the error handler ever records it, so a successful write through `withAudit('WRITE' \| 'CASE_CREATE' \| …)` leaves no audit row unless the controller logs by itself. `logAuditAction` (`audit.service.ts:74-91`) drops `caseId`, `outcome`, `actorType`, `requestId`, `ipAddress` given by callers: warrant events lose their case, and `PERMISSION_DENIED` is stored with outcome `SUCCESS`.
- **X-6 Audit action names not in `enum AuditAction`.** `'FACE_MATCH_SEARCH'` (`face-recognition.controller.ts:185`), `'SYSTEM_CONFIG_CHANGE'` (`insider.routes.ts:63`), `'DELETE'` (`memory/memory-erasure.service.ts:37`), filter values `CREATE`/`UPDATE`/`DELETE` (`audit.routes.ts:62`). All hidden by `any`. Each one makes `audit.record` throw.
- **X-7 `EvidenceFile.sourceType` is never set.** The upload controller does not read form fields (`evidence.controller.ts:40-51`), `ingest` stores `null` (`evidence-intake.service.ts:241`), no route or job copies `suggestedSourceType`. Consumers that require it: `importers/import.service.ts:31` (preview, 400), commit, and `inngest/steps/process-tabular.step.ts:10` (throws for every CSV/XLSX). `validations/evidence.validation.ts` (schema with `sourceType`) is imported by nothing.
- **X-8 Outbox topics without consumer.** `person.merged`, `person.unmerged` (`entity-resolution.controller.ts:202,302`) are relayed to Inngest (`outbox-relay.ts`) where no function is triggered by them. Only `evidence.received`, `graph.project`, `analytics.compute`, `cdr.towers.resolve` have consumers.
- **X-9 Audit hash chain.** `audit.routes.ts:110-144` and `inngest/audit-verify.ts` verify `prevHash`/`entryHash`; no code or DB trigger writes them. `dashboard.service.ts:145` reports `auditChainIntact: true`.
- **X-10 Response masking destroys dates.** `sensitive/mask.middleware.ts:14-41` rebuilds every object with `Object.entries`; a `Date` has no own enumerable keys, so every date in every JSON response becomes `{}`; Prisma `Decimal` values (transaction amounts) become their internal `{s,e,d}` object. Applies to all routes below `app.ts:71`.
- **X-11 Money router param name.** `requireWarrant` expects `req.params.caseId`; the money router is mounted with `:id` (`routes/index.ts:63`), the controller reads `req.params.id`.
- **X-12 `commitImport` argument.** Controller sends `profileId` (string) into the `profile: ImportProfileDef | null` parameter (`evidence.controller.ts:363-366` vs `importers/import.service.ts:94-100`).
- **X-13 `AppResponse.ok` argument order.** `dashboard.controller.ts:27` passes the data as the message.
- **X-14 Export custody log.** `case-export.service.ts:42` filters `resourceType: 'EvidenceFile'`; writers use `'evidence'`. Export status `COMPLETED` vs schema comment `READY`; dashboard counts `PENDING` exports as "awaiting" (`dashboard.service.ts:128`) although exports are synchronous.
- **X-15 Erasure approvals.** Routes allow only ADMIN; the service needs SUPERVISOR + ADMIN.
- **X-16 Chat approval.** Proposer needs `graph:proposeWrite`, approver needs `graph:approveWrite`, and `nl-query.controller.ts:108` + `rag/workflow.ts:229` demand that both are the same user.
- **X-17 Unmask state.** `sensitive/unmask.controller.ts:44-50` writes to `req.session`, `mask.middleware.ts:7-8` reads it; `req.session` is rebuilt per request.
- **X-18 Two multipart stacks.** Evidence and chat upload use busboy with no size limit; `middleware/upload.middleware.ts` (multer, 50 MB, MIME allow-list) is imported in two route files and used in none; face search uses a third inline multer.
- **X-19 Two ways to call the Python services.** `dlp/watermark.service.ts` uses global `FormData` + `Blob`; `face-recognition.controller.ts:130-140` and `services/face-processing.service.ts:34-41` use npm `form-data` with `fetch`.
- **X-20 MFA flag.** `middleware/require-auth.middleware.ts:42` and `middleware/mfa.middleware.ts:17` read `session.twoFactorVerified`; the string does not occur anywhere in `node_modules/better-auth`. A user who turns 2FA on would get 403 `MFA_REQUIRED` on every route **(not run; owner: auth audit)**.
- **X-21 OpenAPI vs server.** 104 documented operations vs 115 routed; 11 missing (list in the registry row); every schema `z.any()`; status codes and content types wrong for uploads, tiles, download, SSE.
- **X-22 `pg_trgm`.** Used by `services/entity-resolution.service.ts:88`; created only by the orphan file `server/prisma/trgm.sql`.
- **X-23 PATTERNS.md vs code.** See the PATTERNS.md row.

---

### 4. Top defects by severity

#### Blocker (a feature does not work for anyone)

1. **RBAC matrix gaps: 25 routes answer 403 to every role** — `auth/policy/matrix.ts:14-100` vs `cdr.routes.ts:16,34`, `money.routes.ts:13,19,25`, `police-station.routes.ts:20-40`, `offence.routes.ts:15`, `warrant.routes.ts:15`, `unmask.routes.ts:15`, `memory.routes.ts:13,18`. Correct: add the grants (or map `manage` to read/write) and add a test that every `requirePermission(resource, action)` pair is held by at least one role.
2. **`req.user` is undefined: 12 handlers always 500** — list in X-2. Correct: `req.session.user.id`.
3. **BigInt cannot be serialised** — `evidence.controller.ts:95-101,115-124`, `audit.routes.ts:48,85,147`. Correct: `select` the fields needed and convert (`Number`/`String`), or one JSON replacer in `AppResponse`.
4. **Case export always fails** — `case-export/case-export.service.ts:2-4,81` against `archiver@8.0.0`. Correct: `new ZipArchive(...)`; remove the `@ts-ignore`.
5. **Evidence intake fails or hangs for files under 4100 bytes; rejects common CSV/DOC uploads; no size limit** — `evidence/evidence-intake.service.ts:110-126,147-149,158-182`. Correct: buffer the head with a `PassThrough`/peek that never consumes past `end`, use `pipeline` with back-pressure, enforce a byte limit, compare MIME by family.
6. **`sourceType` never set: CSV pipeline and import preview/commit unusable** — X-7.
7. **Dashboard returns the data in `message`** — `dashboard/dashboard.controller.ts:27`.
8. **Face search cannot work** — `face-recognition.controller.ts:130-140` (multipart) and `:185` (audit enum); pipeline twin `services/face-processing.service.ts:34-41`.
9. **Mount order: `/api`-level `requireAuth` in front of the HR webhook** — `routes/index.ts:79-80,90`, `memory.routes.ts:9`, `preferences.routes.ts:8`.
10. **Audit trail is not trustworthy** — reads are dropped (X-4), successful writes are not recorded (X-5), the hash chain is never written so verify is always invalid (`audit.routes.ts:89-152`), list and tail crash (BigInt).
11. **All dates in all JSON responses become `{}`** — `sensitive/mask.middleware.ts:14-41` (outside this scope; affects every route here).
12. **Erasure can never be executed** — `erasure.routes.ts:12-28` vs `ops/erasure.service.ts:34-67`.
13. **Entity resolution SQL needs `pg_trgm`, which nothing installs** — `services/entity-resolution.service.ts:82-93`.
14. **Uploads to the bundled MinIO are expected to fail on the forced SSE header** — `storage/object-store.ts:30` **(not run)**.

#### Major (works, but wrong or unsafe)

15. No case check on NL query and chat; file stored in a case before any check — `nl-query.controller.ts:10-34,46-60`.
16. Case export has no case check — `case-export.routes.ts:19`, `case-export.service.ts:15-28`.
17. ER: any candidate readable, bulk reject and undo unscoped; undo does not undo — `entity-resolution.routes.ts:19-23,46-56`, `entity-resolution.controller.ts:46-71,263-309`.
18. Person profile leaks all links of any person and full `User` rows — `people.controller.ts:22-36`.
19. Any thread readable by any user — `memory.controller.ts:18-22`, `memory.routes.ts:15`.
20. Watch-list warrant checked against a client-chosen case id — `money.routes.ts:29-34`, `auth/rbac.middleware.ts:88-91`.
21. Warrants: request and approval are not scoped to case or station; approval is not transactional — `warrant.controller.ts:44-84,87-205`.
22. `POST /api/evidence/:id/verify` is a placeholder that always says verified, with no access check — `evidence.controller.ts:299-310`, `evidence.routes.ts:92-95`.
23. Face search: scope value other than `STATION` searches everywhere without reason; permission is `case:read`; no audit middleware — `face-recognition.controller.ts:122-127,163`, `face-recognition.routes.ts:37-41`.
24. Access inbox shows all stations' pending requests — `access.routes.ts:128-141`; cross-scope search searches only the own case and burns budget before the check — `access.routes.ts:61-79`.
25. HR webhook: accepted without a signature when the secret is unset, signature over re-serialised JSON — `insider.routes.ts:16-34`, `insider/jml.service.ts:22-30`.
26. `PATCH /api/cases/:id` can archive or move a case; creator is not assigned; archive reason lost — `case.controller.ts:29,51,61,84-85`.
27. Chat attachment race; resume can only be self-approval — `nl-query.controller.ts:46-66,108-110`.
28. Dashboard numbers are canned or unscoped; "audit chain intact" hard-coded — `dashboard/dashboard.service.ts:62-64,88,94,100-110,125-131,145-151,161-165`.
29. Export skips unreadable files but lists them in the signed manifest; custody log always empty — `case-export.service.ts:39-46,99-106`.
30. Invite revoke does not stop an active user; role change unvalidated and not applied to the user — `invited-user.controller.ts:70-80,126-132`.
31. Watermark trace route has no body parser — `dlp.routes.ts:129-139`.
32. Missing-body crashes (`req.body` undefined) — `entity-resolution.controller.ts:76,231`, `erasure.routes.ts:13`, `ledger.routes.ts:73`, `nl-query.controller.ts:11,94`, `evidence.controller.ts:355,363`, `invited-user.controller.ts:126`.
33. Download: non-ASCII file name crashes the header; step-up is advisory; silent un-watermarked fallback — `evidence.controller.ts:271-296`.
34. Map: live recompute overwrites the shared cache — `map.controller.ts:29-36`.
35. `/readyz` false negative on MinIO and error-message disclosure — `health.routes.ts:32-82`.
36. OpenAPI registry is a skeleton and misses 11 routes — `openapi/registry.ts`.
37. Audit list filter enum wrong — `audit.routes.ts:62,79`.
38. SUPERVISOR scope lost in ER and people controllers (no `policeStationId`) — `entity-resolution.controller.ts:12-18`, `people.controller.ts:9-15`.

#### Minor

39. `require('crypto')` in ESM — `warrant.controller.ts:141,273`.
40. `AppResponse.noContent` answers 200 with a body (`types/app-response.ts:38-40`), used at `dlp.routes.ts:76,123`, `memory.controller.ts:28`, `police-station.controller.ts:54`.
41. Unused imports: `evidence.routes.ts:12`, `nl-query.routes.ts:7`, `health.routes.ts:1`, `dashboard.routes.ts:4`, `audit.routes.ts:95-96,102`, `evidence.controller.ts:4,10`, `memory.controller.ts:4`, `warrant.controller.ts:2`, `storage/object-store.ts:1`, `services/entity-resolution.service.ts:3,5`, `openapi/registry.ts:3,5,8`.
42. Dead code: `storage/object-store.ts:53-60`, `case-export/export-verify.service.ts`, `export/templates/*`, `validations/evidence.validation.ts`, `middleware/upload.middleware.ts` (unused), response schemas in `dashboard/dashboard.schemas.ts:7-127`.
43. Placeholder tests: `controllers/nl-query.controller.test.ts`, `evidence/evidence-intake.test.ts:59-62,64-81,107-109`, `openapi/route-registry.test.ts:19`, skipped `services/entity-resolution.service.test.ts:13`.
44. Wrong audit action labels: `case.routes.ts:44`, `invited-user.routes.ts:64,74`, `invited-user.controller.ts:136`, `warrant.routes.ts:21`.
45. Graph analytics: `topK` not in the snapshot key; duplicate compute events while polling — `graph.controller.ts:19-38`.
46. Stale header comments with wrong paths — `access.routes.ts:1-11`, `dlp.routes.ts:1-12`, `health.routes.ts:8-15`, `map.routes.ts:10`.
47. Plain `Error` instead of `AppError` — `ledger.routes.ts:27,45,62`, `memory.controller.ts:58`.
48. `PATTERNS.md` out of date (see its row).
49. PDF report cannot print Devanagari — `case-export/export-pdf.service.ts`.
50. Duplicate resolver code and needless dynamic imports — `evidence.routes.ts:100-147`.

---

### 5. Could not verify

- Nothing was executed (no install, build, server or tests, as instructed). All "(not run)" items are from reading code and library source.
- `form-data` + global `fetch` under Bun: the missing boundary header is certain from the code; the exact failure on the wire was not observed.
- MinIO refusing `ServerSideEncryption: 'AES256'` without KMS: known MinIO behaviour, not observed here.
- Small-file intake: whether it errors or hangs depends on the stream's `autoDestroy`; both end in a failed upload.
- Inngest v4 `createFunction({ id, triggers }, handler)` and cron behaviour: type-checks, not run.
- Internals of `cdr/*`, `money/*`, `access/*`, `dlp/*`, `rag/*`, `importers/*` were only read where the in-scope code calls them.
- The client's expectations for response shapes were not compared (client is outside this scope).

## Audit D — server data and pipeline code (importers, parsers, jobs, CDR, money, geo, ledger, schema, scripts)

Branch `fix/rebuild` at `174b1fc`. Read-only audit. All paths are relative to `server/src/` unless they start with `server/`.

Scope: `server/src/{importers,parsers,inngest,cdr,money,geospatial,ledger,validations,types,lib,sensitive,security,agent}`, `outbox-relay.ts`, `server/prisma/**`, `server/scripts/**`, and `server/src/config/` (not covered by audits A, B or C). `generated/` excluded. All read in full.

Overlap: audit A already has rows for `outbox-relay.ts`, `agent/*`, `lib/*`, `security/*`, `sensitive/*`, `types/*`, `validations/*`. Those rows are not repeated; only new points are added here, and audit A's cross-case agent-tool defect is not counted again.

The working tree was being changed by someone else during the audit (config, providers, vector search, `lib/auth.ts`, `lib/llm-harness.ts`, two scripts, `prisma/schema/entities.prisma`, two new migrations, compose files, the Python services). No file cited under `cdr/`, `money/`, `importers/`, `parsers/`, `inngest/`, `ledger/` or `geospatial/` changed. Re-check anything cited in the other folders.

How this was checked:
- Every file read; library behaviour checked in `server/node_modules` (Prisma 7.10.0 + adapter-pg, inngest 4.20, neo4j-driver 6.2.0, exceljs 4).
- Raw SQL: the real service functions were called with a stubbed database client to capture SQL and parameters, then each statement was checked with `PREPARE` + `EXPLAIN` in a read-only session on a local test Postgres 17 that already had the schema. No rows were read or written.
- Importer functions and `commitImport` were run under `bun test` with stubbed database and storage.
- The test harness lived outside the repo. The server, Neo4j, Inngest, the ledger and the Python services were not run.
- **(run)** = reproduced as above. **(not run)** = concluded by reading only.

Status: working = does what it says; partial = runs but has real defects; broken = the main path fails; dead = not used or placeholder.

Note on reachability: `auth/policy/matrix.ts` now grants `cdr` and `money` (L24-26, L56-57, L80-81), so the CDR and money defects below are reachable through the API. The import endpoints are still blocked earlier by audit C's findings (`EvidenceFile.sourceType` never set; `req.user` undefined in commit), so the importer defects appear as soon as those are fixed.

### 1. File table

Defect ids (D1...) refer to section 4.

#### importers

| File | Lines | Purpose | Status | Defects (concrete, with line numbers) | Action |
|---|---|---|---|---|---|
| `importers/import.service.ts` | 185 | Preview and commit of CDR / bank files | broken | L176-182 writes `COMPLETED` with 0 rows inserted; L107-111 then returns that summary forever (D4). L16, L44, L77-81: only 26 rows read, reported as `totalRows` (D25). L146 `holderAccountId` unchecked (D26). L113 needs `sourceType`, which nothing sets (audit C). | fix |
| `importers/writer.ts` | 171 | Bulk insert of call records and transactions | partial | L147-163 counterparty account is dropped (D12). L114-116 subject's IMEI / IMSI / cell stored on a row whose caller may be the other party (D2). L79-102 phone device history written only for the first row of each number. L3 says projection goes through the outbox; nothing is written there (D29). | fix |
| `importers/reader.ts` | 123 | CSV / XLSX row reader | broken | L89, L103 `String(cell.value)`: dates, formulas, rich text unreadable (D11). L74-93 first loop does nothing with its rows. | fix |
| `importers/bank.importer.ts` | 101 | Bank row normaliser | broken | L56-62 `0.00` withdrawal beats a real deposit (D3). L45 comment promises a combined amount column; none exists (D22). L19 `DEPOSIT` maps to mode `CARD` (contains `POS`) (D40). L93 counterparty fields parsed, then dropped by the writer. | fix |
| `importers/cdr.importer.ts` | 115 | CDR row normaliser | broken | L20-24 SMS types become voice types (D10). L91 `parseInt` on `00:01:30` gives 0 (D21). L85-86 both branches keep an invalid IMEI / IMSI (warning only). | fix |
| `importers/normalise-amount.ts` | 49 | Indian amount parser | partial | L44-49 `DEBIT` / `CREDIT` return null (D22). | fix |
| `importers/normalise-date.ts` | 81 | Date parser | partial | L18-19, L55-67 day/month order chosen per row (D24). L31-42 `inferDayFirstFromSample` is used only by its test. | fix |
| `importers/normalise-misc.ts` | 79 | IFSC, VPA, narration, row hash | partial | L74-79 hash of the raw row: two identical real rows are dropped as duplicates (D40). | keep |
| `importers/normalise-phone.ts` | 73 | E.164 and IMEI / IMSI checks | working | L61-64 `'+' + digits` fallback can turn a bad Indian number into a foreign one (D40). Hyphenated sender ids (`VM-HDFCBK`) are rejected. | keep |
| `importers/header.ts` | 101 | Profile matching | working | None found. | keep |
| `importers/types.ts` | 123 | Types | working | None. | keep |
| `importers/profiles/*.json` | 87 | Two built-in profiles | working | The `ImportProfile` database table is never read or written by any runtime code; only these two files exist as profiles. | keep |
| `importers/*.test.ts` (6) | 169 | Unit tests | partial | `import.service.test.ts` mocks the database; none cover D3, D4, D10, D11. | extend |

#### parsers

| File | Lines | Purpose | Status | Defects (concrete, with line numbers) | Action |
|---|---|---|---|---|---|
| `parsers/registry.ts` | 142 | MIME to parser | partial | L24-32 maps `.txt`, `.md`, `.json` to types that have no parser (D31). | fix |
| `parsers/index.ts` | 27 | Barrel and registration | working | None. | keep |
| `parsers/types.ts` | 182 | Types | working | None. | keep |
| `parsers/pdf/chunk-pages.ts` | 137 | PDF to chunks | partial | L129-132 passes `structFields` to `chunkPages`, which never puts them in chunk metadata (D42). L120-125 `NEEDS_REVIEW` cannot trigger (confidence dropped) and would be overwritten (D15). | fix |
| `parsers/pdf/extract-pages.ts` | 43 | Calls the document service | partial | L33-39 drops `confidence`. L16 no timeout. | fix |
| `parsers/image/chunk-image.ts` | 90 | OCR parser for images | dead | The image pipeline never calls it (D15). L75-84 would store the invented text `Image with no extractable text.` as a chunk (D44). | wire or delete |
| `parsers/doc/chunk-doc.ts` | 73 | DOC / DOCX chunks | working | L17 imports `../registry.ts` while siblings use `.js`. Not run. | keep |
| `parsers/doc/extract-doc.ts` | 74 | Text from DOC / DOCX | working | Not run. | keep |
| `parsers/doc/extract-structured-fields.ts` | 147 | `Label: value` extraction | dead | Output is discarded by the PDF parser. L87, L94: CRLF lines never match (D42). | wire or delete |
| `parsers/csv/csv.parser.ts` | 65 | CSV as text chunks | dead | CSV uploads go to the tabular pipeline, which never calls `rawChunk`. L50-55 parse errors only logged. | delete |
| `parsers/**/*.test.ts` (2) | 134 | Unit tests | working | Not run. | keep |

#### inngest and outbox

| File | Lines | Purpose | Status | Defects (concrete, with line numbers) | Action |
|---|---|---|---|---|---|
| `inngest/client.ts`, `index.ts`, `types.ts` | 50 | Client, function list, event type | working | See audit A for the unused signing key. | keep |
| `inngest/functions/process-evidence.ts` | 94 | Main evidence job | broken | L18 idempotency on file id blocks reprocessing (D18). L76-81 overwrites `NEEDS_REVIEW` and marks empty runs `COMPLETED` (D15). | fix |
| `inngest/steps/run-stage.ts` | 52 | Stage logging | partial | L13 reads an earlier `COMPLETED` log and never uses it: retries redo the work (D18). | fix |
| `inngest/steps/chunk-and-persist.step.ts` | 47 | Parse and store chunks | partial | L29 new random ids on every attempt: duplicate chunks (D18). | fix |
| `inngest/steps/extract-entities.step.ts` | 68 | NER to tables | partial | L31, L47 plain `createMany`: duplicates on retry (D18). The NER request shape is covered by audits B and G. | fix |
| `inngest/steps/process-tabular.step.ts` | 25 | Tabular stage | dead | Imports `commitImport`, never calls it; both paths return "awaiting mapping" (L18-24) and the job then says `COMPLETED` (D15). | rewrite |
| `inngest/steps/anchor-original.step.ts` | 22 | Ledger anchor stage | partial | Stage is `COMPLETED` when anchoring failed (D16). | fix |
| `inngest/steps/embed-index.step.ts`, `extract-faces.step.ts`, `link-entities.step.ts` | 98 | Wrappers around services | working | Service and provider defects are in audits B and C. | keep |
| `inngest/pipelines/document.pipeline.ts`, `tabular.pipeline.ts` | 51 | Stage order | working | None of their own. | keep |
| `inngest/pipelines/image.pipeline.ts` | 15 | Image stages | partial | Anchor and faces only; no OCR (D15). | fix |
| `inngest/functions/graph-projector.ts` | 22 | Projects a case to Neo4j | working | Not run. | keep |
| `inngest/functions/graph-drift.ts` | 75 | Daily PG vs Neo4j count | partial | L23 counts case-role rows, not persons; L35-42 returns no row when a case has no calls (D28). | fix |
| `inngest/functions/compute-analytics.ts` | 48 | Graph analytics snapshot | working | Payload shape mismatch with agent tools is in audit A. | keep |
| `inngest/functions/cleanup-expired-threads.ts` | 29 | Delete old chat threads | working | Cascades exist in the schema. Not run. | keep |
| `inngest/functions/cdr-tower-resolve.function.ts` | 27 | Link call records to towers | broken | Nothing sends `cdr.towers.resolve` (D29) and its SQL cannot run (D9). | fix |
| `inngest/audit-verify.ts` | 67 | Daily audit chain check | broken | L55-62 alert for user `SYSTEM` (D17). L13 loads the whole table. | fix |
| `inngest/vector-reconciler.ts` | 109 | Re-sync vectors | partial | L93-100 same FK failure for faces (D17); no "3 failures" rule as the comment says. | fix |
| `inngest/audit-threat-monitor.ts` | 99 | 5-minute anomaly rules | partial | See D35. | fix |
| `inngest/zone-risk-recompute.ts` | 45 | 6-hourly zone scores | partial | L74-76 stamps `Location.h3Index`, which scoring does not use; stale cells are never removed (D27). | fix |
| `outbox-relay.ts` | 50 | Outbox to Inngest | partial | See audit A (overlap, no claim, no event id, topics with no listener). | fix |

#### cdr

| File | Lines | Purpose | Status | Defects (concrete, with line numbers) | Action |
|---|---|---|---|---|---|
| `cdr/cdr.db.ts` | 82 | Raw SQL helper | partial | L46 timeout code never matches; 10 s limit unreachable (D20). | fix |
| `cdr/common-numbers.service.ts` | 75 | Shared contacts | broken | L73 wrong parameter list (D7). | fix |
| `cdr/roaming.service.ts` | 97 | Roaming periods, SMS analysis | broken | L40-41, L89 `'SMS'` is not a `CallType`; L92 invalid `ORDER BY` (D8). L25 `'ABROAD'` unreachable because L32 removes nulls. | fix |
| `cdr/cell-tower.service.ts` | 136 | Tower import and FK resolve | broken | L118, L132 `UPDATE ... LIMIT` (D9). L47, L63 silent drop, global table (D30). | fix |
| `cdr/tower-dump.service.ts` | 99 | Numbers seen at towers | broken | L58-71 reports the called party as present (D1). | fix |
| `cdr/imei-imsi.service.ts` | 146 | SIM / handset swaps | broken | L27-31, L71-74, L129-133 joins IMEI and cell on the caller (D2). SIM swap with a new number cannot be detected: everything is filtered to one number first. | fix |
| `cdr/location-trail.service.ts` | 170 | Movement trail | broken | L108-112 shows the other party's cells as the target's (D2). L72-77 night ends 06:30 (D23). | fix |
| `cdr/top-contacts.service.ts` | 85 | Contacts, first / last | partial | L13-18 night ends 06:30 and depends on session time zone (D23). Target not normalised (D14). | fix |
| `cdr/activity-heatmap.service.ts` | 34 | 24x7 grid | broken | L21-22 converts in the wrong direction (D13). Outgoing rows only. | fix |
| `cdr/burst-sql.service.ts` | 58 | Call bursts | partial | L44-55 (D38). | fix |
| `cdr/conference-calls.service.ts` | 54 | Near-simultaneous calls | working | SQL plans (run). Results not checked against data. | keep |
| `cdr/follow-up-calls.service.ts` | 64 | A to B to C chains | working | SQL plans (run). Target not normalised (D14). | keep |
| `cdr/cdr.schemas.ts` | 175 | Request schemas and row types | partial | L19-80 numbers are any non-empty string (D14). | fix |
| `cdr/cdr.test.ts`, `cdr-perf.test.ts` | 150 | Tests | partial | SQL helper is mocked, so D7, D8 pass; perf test only checks constants (D43). | rewrite |

#### money, geospatial, ledger

| File | Lines | Purpose | Status | Defects (concrete, with line numbers) | Action |
|---|---|---|---|---|---|
| `money/trail-search.service.ts` | 118 | Recursive money trail | broken | L15 vs L40 column type mismatch, query cannot run (D6). L88-89, L106, L114 (D39). | fix |
| `money/watch-list.service.ts` | 46 | Freeze letter and CSV | broken | L9-13 no case check; L21-23 unescaped CSV; L33 asserts involvement (D5). | fix |
| `money/mule-score.service.ts` | 160 | Rule score | partial | L44-48, L68-74 (D39). L138-150 SHARED_VPA can never fire (D12). | fix |
| `money/upi-graph.service.ts` | 109 | Account / VPA graph | partial | L98-106 merges repeat transfers; edges carry no amount (D39). | fix |
| `money/money.schemas.ts` | 68 | Request schemas | partial | L5, L12, L31 cuid-only ids (D41). Watch-list body has no `caseId`, yet the warrant check reads it (D5). | fix |
| `money/money.test.ts` | 48 | Tests | partial | All database calls mocked (D43). | rewrite |
| `geospatial/zone-risk.service.ts` | 143 | Risk score per H3 cell | partial | L44-46, L134-141 (D27). | fix |
| `geospatial/zone-cache.repository.ts` | 83 | Score store | partial | Upsert only; never deletes (D27). Shared cache overwrite is in audit C. | fix |
| `geospatial/h3-indexing.service.ts` | 68 | H3 helpers | working | L121-136 one update per row. No runtime code creates `Location` rows. | keep |
| `ledger/ledger-client.service.ts` | 196 | HTTP client for the ledger | partial | L66, L104-117 (D32). | fix |
| `ledger/evidence-anchoring.service.ts` | 62 | Anchor a file hash | broken | L26-33, L35-40 failure path does nothing useful (D16). | fix |
| `ledger/warrant-verification.service.ts` | 46 | Warrant check | working | Fails closed. L35 `DENIED` is stored as `SUCCESS` (audit A). A negative answer is cached 60 s. | keep |
| `ledger/warrant.test.ts` | 99 | Tests | dead | Tests local copies of the logic, not the modules (D43). | rewrite |

#### validations, types, lib, sensitive, security, agent, config

| File | Lines | Purpose | Status | New points beyond audit A | Action |
|---|---|---|---|---|---|
| `validations/case.validation.ts`, `invited-user.validation.ts` | 76 | Bodies | partial | L31 and L16: cuid-only station id rejects the demo stations `station-1` / `station-2` (D41). | fix |
| `validations/evidence.validation.ts` | 52 | Upload body | dead | Audit A. | delete |
| `validations/pagination.validation.ts`, `police-station.validation.ts` | 36 | Bodies | working | None. | keep |
| `types/*` (3) | 122 | Error, response, typings | working | `app-error.ts` was being edited. | keep |
| `lib/db.ts`, `session.ts`, `llm-harness.ts`, `auth.ts` | 317 | Core libs | see A | `auth.ts` and `llm-harness.ts` were being edited; not re-judged. | - |
| `sensitive/*` (4) | 166 | Mask and unmask | see A | None. | - |
| `security/*` (5) | 172 | Unused security helpers | dead | Audit A. | delete |
| `agent/tools/graph-tools.ts` | 413 | Graph tools for the agent | broken | Audit A (cross-case results, float `LIMIT`, string vs datetime, ignored options) and audit B (`TRANSFERRED_TO` vs `TRANSACTS`). Nothing new. | rewrite |
| `agent/tools/propose-link.tool.ts` | 112 | Link validation | partial | L104-108 no asset check for `LinkPersonToAsset` (noted by A). | fix |
| `config/env-schema.ts`, `raw-env.ts`, `features.ts`, `env-docs.ts`, `env-example.ts`, `env-file.ts` | about 700 | Settings (split out after audits A-C) | working | In progress during the audit. No defect found by reading; not run. | keep |

#### server/prisma and server/scripts

| File | Lines | Purpose | Status | Defects (concrete, with line numbers) | Action |
|---|---|---|---|---|---|
| `server/prisma/schema/*` (21) | 2,257 | Data model | working | No drift against the four migrations (section 2). | keep |
| `server/prisma/migrations/*` (4) | 2,221 | SQL history | working | Third and fourth need the `vector` and `pg_trgm` extensions. Not applied to an empty database by this audit. | keep |
| `server/prisma.config.ts` | 24 | CLI config | partial | `directUrl` is ignored by Prisma 7 (D37). | fix |
| `server/scripts/bootstrap-admin.ts` | 51 | First admin invite | working | Creates a real `ADMIN` user `system@crimenet.local`; an expired invite is never renewed (D44). | keep |
| `server/scripts/dev.ts`, `graph-rebuild.ts`, `check-file-size.ts`, `size-allowlist.json` | about 210 | Tooling | working | `graph-rebuild.ts` only merges; never removes stale nodes. | keep |
| `server/scripts/check-file-size.test.ts` | 140 | Test | partial | Re-implements the helper instead of testing it (D43). | fix |
| `server/scripts/sandbox-demo.ts`, `demo-data.ts` | 613 | Demo data | partial | Guarded against production; see D34. | fix |
| `server/scripts/eval-rag.ts` | 114 | RAG quality report | broken | L40-43 invents perfect scores (D19). | rewrite |
| `server/scripts/dev/import-utils.ts`, `import-folder-dataset.ts`, `generate-synthetic-data.ts`, `seed-graph.ts` | 779 | Dev loaders | broken | Cannot run (D33). | delete |
| `server/scripts/dev/synthetic-generators/*`, `README.md` | 186 | Random data for dev | working | Used only by the broken loaders. | - |
| `server/scripts/restore-drill.sh` | 22 | Restore rehearsal | broken | L7, L20 missing files (D33). | rewrite |
| `server/scripts/k6/*` (2) | 96 | Load / chaos tests | broken | Call routes that do not exist (D33). | rewrite |
| `server/scripts/provision-vector-indexes.ts`, `reindex-hybrid.ts` | about 160 | Vector index tooling | partial | `reindex-hybrid.ts` writes only `chunkId` and `caseId` as metadata (D36). Both were being edited. | fix |
| `server/scripts/watermark-trace.ts` | 90 | Trace a leaked file | working | Read only; the service endpoint was not checked. | keep |
| `server/scripts/env-example.ts` (and new setup scripts) | - | In-progress tooling | not audited | Appeared during the audit. | - |

### 2. Schema and migrations

- `prisma migrate diff --from-empty --to-schema prisma/schema` compared by script with the four migrations applied in order: 79 tables, 150 indexes, 126 foreign keys, 55 enums on both sides. **No drift** (run, offline).
- `pg_trgm` (audit C X-22) is now handled by `20261216120100_person_name_trigram`, added during the audit.
- `vector_record.embedding` is `vector` with no dimension, so it has no nearest-neighbour index: pgvector search scans the table.

### 3. Events: who sends, who listens

| Event / outbox topic | Sender | Listener | Result |
|---|---|---|---|
| `evidence.received` | intake, reprocess | `process-evidence` | ok, except D18 |
| `graph.project` | graph-drift, graph-write-executor | `graph-projector` | ok |
| `analytics.compute` | graph controller | `compute-analytics` | ok |
| `cdr.towers.resolve` | **none** | `resolve-cdr-cell-towers` | never runs |
| `audit/log.read` | `audit.service.ts` | **none** | read audits lost (audit C X-4) |
| `ledger.anchor.retry` | `evidence-anchoring.service.ts` | **none** | marked `SENT`, never retried |
| `person.merged`, `person.unmerged`, `access.urgent.notification`, `access.sla.escalation` | controllers, urgency service | **none** | marked `SENT` (audits A, C) |

### 4. Ranked defects

#### Critical (wrong evidence, corrupted data, or data exposed)

- **D1. Tower dump names people who were not at the tower.** `cdr/tower-dump.service.ts:58-71` adds the called party of every call whose *first cell* matched. That cell is the subject's, not the other party's. Reproduce: import the tower master and one outgoing call A to B with A on tower T; `POST .../cdr/tower-dump {"towers":["T"],"window":...}`; B is listed with presence 1. (not run)
- **D2. The subject's handset and location are attributed to the other party.** The importer stores the subject's IMEI, IMSI and cell on the row (`importers/writer.ts:114-118`, subject = `targetMsisdn`), but `cdr/imei-imsi.service.ts:27-31,71-74,129-133` and `cdr/location-trail.service.ts:107-112` join on `callerPhoneId`. Reproduce: import target X's CDR containing an incoming call Y to X; location trail for Y shows X's towers and IMEI map for Y shows X's handset. Join on `targetMsisdn`. (not run)
- **D3. Credits are saved as zero-value debits.** `importers/bank.importer.ts:56-62`: any non-empty withdrawal cell wins, including `0.00`, a common statement layout. Reproduce: withdrawal `0.00`, deposit `5000.00` gives `DEBIT 0`. (run)
- **D4. A wrong mapping is reported as success and cannot be undone.** `importers/import.service.ts:176-182` stores a summary and `COMPLETED` when every row failed; `:107-111` returns it on every later call. Reproduce: commit with an empty mapping: 0 inserted, all errors, `COMPLETED`; commit again with a correct mapping: the old summary comes back, nothing is written. (run) The approved chat "ImportCsv" proposal calls it exactly this way, with `{}` and holder `'unknown-holder'` (`nl-query/graph-write-executor.service.ts:147`). (not run)
- **D5. Watch list exports any account and states it is involved.** `money/watch-list.service.ts:9-13` selects accounts by id with no case filter, `:33-38` writes a freeze letter asserting they are "involved in suspicious transactions" for this case, `:21-23` does not escape the CSV. The route's warrant gate reads `req.body.caseId` (`auth/rbac.middleware.ts:88-91`, `routes/money.routes.ts:34-36`) while the export uses the path case, so a warrant held for another case passes. Reproduce: `POST /api/cases/<A>/money/watch-list {"accountIds":["<account of case B>"],"caseId":"<case with warrant>"}`. (not run)

#### High (a main feature fails or silently gives wrong results)

- **D6. Money trail search always fails.** `money/trail-search.service.ts:15` is `numeric(14,2)`, `:40` is `numeric`; Postgres: `recursive query "trail" column 3 has type numeric(14,2) in non-recursive term but type numeric overall`. Cast the anchor column. Reproduce: any `POST .../money/trail`. (run)
- **D7. Common numbers always fails.** `cdr/common-numbers.service.ts:73` passes the targets four times but the SQL numbers them once: `wrong number of parameters`. With a date range, the range placeholders receive phone strings. (run)
- **D8. Roaming periods and SMS analysis always fail.** `cdr/roaming.service.ts:40-41,89` compare `callType` with `'SMS'`; the enum has only `SMS_MO` / `SMS_MT`: `invalid input value for enum`. `:92` then orders by an expression of output aliases, also an error. (run)
- **D9. Tower resolution cannot run.** `cdr/cell-tower.service.ts:118,132`: `UPDATE ... LIMIT` is a syntax error in Postgres. `firstCellTowerId` / `lastCellTowerId` stay empty. (run)
- **D10. SMS records are stored as voice calls.** `importers/cdr.importer.ts:20-21` matches `MO` / `MT` before the SMS tests. `SMS_MO` gives `VOICE_MO`, `SMS_MT` gives `VOICE_MT`, `SMS` with direction `MT` gives `SMS_MO`. (run)
- **D11. Excel imports lose dates and computed cells.** `importers/reader.ts:89,103`: a date cell becomes `Mon Jan 05 2026 10:00:00 GMT+...`, which `parseIndianDate` rejects; formula and rich-text cells become `[object Object]`. (run)
- **D12. Imported statements cannot feed money analysis.** `importers/writer.ts:147-163` sets only the holder's side and drops counterparty account and IFSC, so trails, UPI edges, fan-in / fan-out and graph transfer edges stay empty. No runtime code creates a `BankAccount` or `PaymentHandle` (only reads), so a real statement has no holder account to import into and `SHARED_VPA` can never fire. (not run)
- **D13. Activity heatmap hours are wrong.** `cdr/activity-heatmap.service.ts:21-22` applies `AT TIME ZONE 'Asia/Kolkata'` to a UTC value stored without time zone. 12:00 UTC shows as hour 6 instead of 17. Use `(x AT TIME ZONE 'UTC') AT TIME ZONE 'Asia/Kolkata'`. (run)
- **D14. A normal 10-digit number returns an empty success.** Stored numbers are E.164; CDR targets are passed through unchanged (`cdr/cdr.schemas.ts:19-80`, `controllers/cdr.controller.ts`). Reproduce: `target: "9800000001"` returns 200 with no rows. Client-side formatting not checked. (not run)
- **D15. Files are marked `COMPLETED` when nothing was done.** `inngest/functions/process-evidence.ts:76-81` runs after every pipeline: tabular files import nothing (`process-tabular.step.ts:18-24`); images get faces only, no OCR; a `NEEDS_REVIEW` set by a parser is overwritten; and PDF pages lose `confidence` (`parsers/pdf/extract-pages.ts:33-39`) so it is never set for PDFs. (not run)
- **D16. A failed ledger anchor leaves no trace.** `ledger/evidence-anchoring.service.ts:26-33` creates an alert with `userId: evidenceId`, which violates the `User` foreign key and is swallowed by `.catch`; `:35-40` queues `ledger.anchor.retry`, which nothing consumes; the stage is logged `COMPLETED`. Reproduce: stop the ledger, upload a file. (not run)
- **D17. Alert jobs crash exactly when they should alert.** `inngest/audit-verify.ts:55-62` and `inngest/vector-reconciler.ts:93-100` use `userId: 'SYSTEM'`; no such user exists (bootstrap creates a generated id). Because no code writes the audit hash chain (audit C X-9), the chain check reaches this path on every run with data. (not run)
- **D18. Reprocess does nothing for 24 h, and retries duplicate rows.** `process-evidence.ts:18` `idempotency` on the file id drops the second `evidence.received`, while the controller has already set `QUEUED` (`controllers/evidence.controller.ts:312-340`). When it does run, `chunk-and-persist.step.ts:29` creates new chunk ids and `extract-entities.step.ts:31,47` insert again. Reproduce: reprocess a file the same day; it stays `QUEUED`. (not run)
- **D19. The RAG evaluation reports invented perfect scores.** `server/scripts/eval-rag.ts:27,40-43`: without an LLM key it writes `mrr`, `recallAt10`, `groundedness` = 1.0 into a report file that does not say they are fake. The golden ids (`CASE-123`, `cuid-1`) can never match real data. If every live item fails, it writes empty metrics and still says "complete". (not run)

#### Medium

- **D20.** `cdr/cdr.db.ts:46` tests `err.code === '57014'`; a Prisma raw error has code `P2010`. The interactive transaction default of 5 s also fires before the 10 s `statement_timeout`. Slow queries return 500, not 408. (not run)
- **D21.** `importers/cdr.importer.ts:91`: duration `00:01:30` is stored as 0 with no warning. (run)
- **D22.** `importers/normalise-amount.ts:44-49` ignores `DEBIT` / `CREDIT` words (direction stays debit), and a statement with one `amount` column plus a type column rejects every row (`bank.importer.ts:45-77`). (run)
- **D23.** `cdr/top-contacts.service.ts:13-18`, `cdr/location-trail.service.ts:72-77`: night is UTC 16:30 to 00:59, that is 22:00 to 06:29 IST. (not run)
- **D24.** `importers/normalise-date.ts:55-67`: each row tries day-first then month-first, so one US-format column yields a mix of swapped and unswapped dates with only an "ambiguous" warning. (not run)
- **D25.** `importers/import.service.ts:44,77-81`: preview reports at most 26 rows as the file totals. (not run)
- **D26.** `importers/import.service.ts:146,155`: transactions are written to whatever `holderAccountId` the client sends; no check that it belongs to the case or a person in it. (not run)
- **D27.** Zone risk: `offenseType` is free text but weights need exact keys, so nearly all weigh 1.0 (`geospatial/zone-risk.service.ts:44-46`); scores are divided by the global maximum, so one theft in a quiet set is RED (`:134-141`); cells that no longer qualify keep their old score. (not run)
- **D28.** `inngest/functions/graph-drift.ts:23,35-42`: compares role rows with distinct person nodes, and the chained `MATCH` returns nothing for a case without calls, so such cases "drift" and are re-projected every day. (not run)
- **D29.** A CDR or statement import sends neither `graph.project` nor `cdr.towers.resolve`; the graph lags until the daily drift job happens to notice. (not run)
- **D30.** `cdr/cell-tower.service.ts:47,63`: rows without `cellId` / `lac` (or a wrongly named header) are dropped and the answer is 201 with `upserted: 0, invalid: 0`. The tower table is global, yet `cdr:write` on any one case can overwrite it. (not run)
- **D31.** `.txt` uploads pass intake (`evidence/evidence-intake.service.ts:28-41`) but have no parser, so the document pipeline fails them. (not run)
- **D32.** `ledger/ledger-client.service.ts:66` counts any HTTP response, including 5xx, as a breaker success; `:114-117` turns every non-409 error into `null` without logging it. (not run)
- **D33.** Scripts that cannot run: `dev/import-utils.ts:7-12` imports five modules or symbols that do not exist and queries `Case` by a non-unique `firNumber` (both loaders, under `@ts-nocheck`); `dev/generate-synthetic-data.ts:21` calls a missing `seed-invited-users.ts`; `dev/seed-graph.ts:45` uses undefined `mockCaseId` after already creating a station and a case; `restore-drill.sh:7,20` needs `docker-compose.scratch.yml` and `src/ledger/verify-chain.ts`, both missing; k6 scripts call `/api/evidence/upload` and `/api/graph/analytics/centrality`. (not run)
- **D34.** Demo seed writes values that look like real proof: `ledgerTxId: 'tx-ledger-...-verified'` (`demo-data.ts:100-132`), made-up file hashes for objects that are never uploaded, and an audit row with an invented `entryHash` (`sandbox-demo.ts:330`). `--reset` swallows every delete error (`demo-data.ts:183-214`) and prints "Cleanup complete". (not run)
- **D35.** `inngest/audit-threat-monitor.ts`: denied reads are never stored (they go to the unconsumed event), so `REPEATED_DENIALS` only sees write routes; the 30-day baselines are computed and unused; 3 exports in 5 minutes raise a `CRITICAL` alert although the comment says 50 in 30 days. (not run)
- **D36.** `server/scripts/reindex-hybrid.ts`: replaces metadata with `chunkId` and `caseId`, so migrated vectors lose `evidenceFileId` and `page` (citations). (not run)
- **D37.** `server/prisma.config.ts`: `directUrl` is not part of the Prisma 7 datasource type (only `url`, `shadowDatabaseUrl`), so `DIRECT_URL` is ignored and migrations use the pooled URL. (not run)

#### Low

- **D38.** `cdr/burst-sql.service.ts:44-55`: returns every sliding window, not the first of each burst, and `callCount` is the threshold, not the real count. (not run)
- **D39.** `money/upi-graph.service.ts:98-106` drops repeat transfers; `money/mule-score.service.ts:68-74` can reuse one credit for many debits (ratio above 1) and `:44-46` ignores minutes for night hours; `money/trail-search.service.ts:88-89,106` reads stored UTC times as server local time and `:114` calls the sum of all hops `totalAmount`. (not run)
- **D40.** Mode `CARD` for `DEPOSIT`; identical rows dropped by row hash; invalid numbers coerced to foreign ones. (not run)
- **D41.** cuid-only schemas reject the demo ids (`acc-rahul`, `station-1`): money screens and case creation give 400 on demo data. (not run)
- **D42.** Structured FIR fields are extracted and then discarded (`parsers/pdf/chunk-pages.ts:129-132`); CRLF text never matches. (not run)
- **D43.** Tautological or fully mocked tests (`warrant.test.ts`, `money.test.ts`, `cdr.test.ts`, `cdr-perf.test.ts`, `check-file-size.test.ts`) let D6-D9 pass. Test these queries against a real Postgres. (not run)
- **D44.** Placeholder text stored as evidence text by the unused image parser; unused CSV parser and `ImportProfile` table; bootstrap creates a standing `ADMIN` system user. (not run)

Counts: critical 5, high 14, medium 18, low 7.

### 5. Could not verify

- Neo4j statements (graph drift, projector, agent tools), Inngest behaviour (idempotency, retries), ledger and Python service calls: nothing was running for this audit.
- Result correctness of the CDR queries that do plan: they were not run against sample data.
- Whether migrations apply cleanly to an empty database: only compared offline.
- Whether the client formats numbers to E.164 before calling CDR endpoints.
- Files changed during the audit were not all re-read afterwards.

## Audit E: `client/` (everything except `client/features` and `bun.lock`)

Branch `fix/full-repair`. Read-only audit: nothing was installed, built, run or tested. Evidence comes from reading the files, the four logs in the scratchpad (`client-tsc.log`, `client-build-noenv.log`, `client-build-env.log`, `client-lint.log`), `server/openapi.json`, and the installed packages in `client/node_modules`.

All paths below are relative to `client/` unless they start with `server/`.

### 0. Summary

- Files in scope (tracked by git): **170**. Status: **55 working, 45 partial, 14 broken, 56 dead**.
- `next build` without env fails before compiling: `next.config.ts:6,13` builds the rewrite destination `undefined/api/:path*` ("Invalid rewrite found").
- `next build` with `BACKEND_URL` set compiles in 9.5 s, then fails at type check with the same 123 errors as `tsc --noEmit`.
- 115 of the 123 errors have one cause: the server OpenAPI document has no component schemas, so the generated `components['schemas']` is `never`, and two hooks type their data from it.
- Beyond the type errors, these break at runtime even after the build is green: sync `params` in the graph page, the dashboard response envelope, the TanStack Table v9 call in `DataTable`, the missing MapLibre worker chunk, the missing theme tokens and fonts, and route guarding that covers only `/home`.
- Lint: 0 errors, 55 warnings (46 of them from linting the minified `public/maplibre-gl-worker.mjs`). `react-hooks/rules-of-hooks`, `no-explicit-any`, `no-unused-vars` and `ban-ts-comment` are switched off in `eslint.config.mjs:10-13`.
- 21 files carry `// @ts-nocheck` (11 in this scope), and `tsconfig.json` excludes `**/*.test.ts(x)`, so the 123 errors undercount the real number.

#### How much of each file was read

- Read line by line: every file in `app`, `components` (non-ui), `lib` (except the generated types), `hooks`, `i18n`, `messages`, `src`, `styles`, `__tests__`, `e2e`, and all root config and doc files.
- `lib/api/generated-types.ts` (3975 lines, generated): path keys and the `components` block were extracted and compared with the spec. The body was not read line by line.
- `components/ui/*` (64 generated shadcn files): 23 read in full; 41 read structurally (imports, exports, hooks, primitives, `render` props) with long class strings collapsed. They all pass `tsc` except `sidebar.tsx`.
- `e2e/helpers/mock-routes.ts` lines 54-99 (dashboard mock body) were seen only as a preview.
- Binary files (`app/favicon.ico`, `public/fonts/*`) and the five default SVGs were not opened. `public/maplibre-gl-worker.mjs` is minified; only its imports were checked.

### 1. File table

#### 1.1 Root config and docs (18)

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `.dockerignore` | 7 | Docker build context filter | partial | L6-7 Python patterns (`__pycache__`, `*.pyc`) copied from another project. L3 ignores only `.env`, not `.env.*`. `__tests__`, `e2e`, `playwright-report` are sent to the build. | fix |
| `.env.example` | 10 | Env template | partial | L1 `NEXT_PUBLIC_APP_URL=` is empty; `features/auth/lib/auth-server.ts:11` uses `??`, so the empty string wins and the server-side `fetch("/api/auth/get-session")` has no origin. Missing: `BETTER_AUTH_COOKIE_PREFIX` (`proxy.ts:36`), `NEXT_PUBLIC_APP_ENV` (`components/sentinel/shell/sandbox-ribbon.tsx:4`). The root README lists `NEXT_PUBLIC_API_BASE_URL` and `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`, which no code reads. | fix |
| `.gitignore` | 43 | Git ignores | working | Standard Next ignore list. | keep |
| `AGENTS.md` | 9 | Next-generated note for coding agents | working | None. | keep |
| `Dockerfile` | 17 | Production image | broken | L6 `bun run build` has no `BACKEND_URL` or `NEXT_PUBLIC_*` build args, so it fails with "Invalid rewrite found". L10 copies `.next/standalone`, but `next.config.ts` has no `output: 'standalone'`. L16 `HEALTHCHECK ... server.js --healthcheck`: nothing implements the flag; it would start a second server on the same port. L8 tag `oven/bun:1.3.14-distroless` not verified. | rewrite |
| `PATTERNS.md` | 142 | Architecture guide | broken | Describes things that do not exist: `middleware.ts` (the file is `proxy.ts`), `lib/permissions.ts` with `RBAC_POLICY` and `hasAccess`, "Edge" runtime, and three guard layers with `requireAuth` in pages (no page calls it). | rewrite |
| `README.md` | 36 | Client readme | dead | Unmodified create-next-app text; mentions the Geist font, which is not used. No setup, env or test instructions. | rewrite |
| `components.json` | 25 | shadcn config (`base-nova`, remixicon) | working | `baseColor: zinc` with `cssVariables: true`, but the variables were never written to `app/globals.css` (see that row). | keep |
| `eslint.config.mjs` | 27 | ESLint flat config | partial | L10-13 turn off `no-explicit-any`, `no-unused-vars`, `ban-ts-comment` and `react-hooks/rules-of-hooks`; the last one hides the conditional hook in `app/(protected)/cases/[caseId]/page.tsx:30`. L18-24 do not ignore `public/**`, so the minified worker produces 46 of the 55 warnings. | fix |
| `next.config.ts` | 19 | Next config: next-intl plugin + `/api` rewrite | broken | L6 `process.env.BACKEND_URL` with no default or check; L13 becomes `undefined/api/:path*` and the build aborts. No `output: 'standalone'` although the Dockerfile needs it. | fix |
| `package.json` | 80 | Scripts and deps | partial | L5-11 no `test`, `test:e2e`, `typecheck` or type-generation script although vitest, Playwright and `openapi-typescript` are installed. L9 `"lint": "eslint"`. L10 `check:size` runs a script in `../server`. L22 `@types/maplibre-gl ^1.14.0` is a stale stub for a library that ships its own types, and it is in `dependencies`. L46 the `shadcn` CLI is a runtime dependency. Imported but not declared: `@radix-ui/react-slot`, `@deck.gl/layers` (both present only transitively), `css-what`, `@testing-library/react-hooks` (both not installed). L72-79 `ignoreScripts` and `trustedDependencies` list the same two packages. | fix |
| `playwright.config.ts` | 20 | Playwright config | partial | No `webServer`; L11 hard-coded `baseURL: 'http://localhost:3000'`; only chromium. Tests need a manually started app and backend. | fix |
| `postcss.config.mjs` | 7 | Tailwind 4 PostCSS plugin | working | None. | keep |
| `proxy.ts` | 82 | Next 16 proxy: cookie-presence redirect | partial | Export shape (`export function proxy`, `config.matcher`) is valid for Next 16. L53 guards only what `isProtectedRoute` returns, and `features/auth/lib/auth-routes.ts:7-10` lists only `/home` and `/workspace`. Header comments say "Edge"; Next 16 proxy runs on Node by default. L36 reads `BETTER_AUTH_COOKIE_PREFIX`, absent from `.env.example`. Presence check only (by design), so a stale cookie passes. | fix |
| `tsconfig.json` | 43 | TS config | working | `@/*` maps to `./*`, which makes `src/` an orphan. Excludes `**/*.test.ts(x)` (L41-42), so tests are never type-checked; `e2e/*.spec.ts` are included, which is why they carry `@ts-nocheck`. Target ES2017. | keep |
| `vitest.config.ts` | 16 | Vitest config (jsdom) | working | Alias sits under `test.alias` (L12-14); works for tests. No `include`, no CSS handling, no coverage. | keep |
| `vitest.setup.ts` | 24 | Global test mocks | partial | L5-7 `next-intl` mock has no `NextIntlClientProvider`, `useLocale` or `useFormatter`; any component importing them fails. L14-18 mocks `next/font/google` Geist fonts the app no longer imports. L20-24 `next/navigation` mock lacks `redirect`, `useParams`, `notFound`. | fix |

#### 1.2 `app/` (26)

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `app/(auth)/layout.tsx` | 11 | Centered auth layout | working | It is still wrapped by the root `SentinelShell` (`app/layout.tsx:41`), so the nav rail and command bar show on the login page. | keep |
| `app/(auth)/login/page.tsx` | 12 | Login page (server) | partial | Calls `await unauth()`, which calls the server `getSession()`; with the empty `NEXT_PUBLIC_APP_URL` from `.env.example:1` that fetch has an invalid URL. Renders `LoginForm` (Google `signIn.social` only). | fix |
| `app/(protected)/admin/audit-log/page.tsx` | 78 | Security and Audit Center tabs | partial | L32-38 use `data-[state=active]:` classes; Base UI tabs expose `data-active`, so the active tab is unstyled. Tab label "Insider Alerts (X3)" leaks a task id. No guard or `CanAccess`; server returns 403, which `lib/api/client.ts:21-22` turns into a redirect to a missing page. | fix |
| `app/(protected)/admin/users/page.tsx` | 178 | User admin: list, ban, revoke, invite | partial | L100-102 role select offers only INSPECTOR, ADMIN, AUDIT_LOGGER (missing SUPERVISOR, ANALYST, FORENSIC_EXPERT). L67, L73 `alert()`. L65-74 ban/revoke have no try/catch and do not refresh the list. L21-34 loads users in `useEffect` instead of `useQuery`. L40, L49 raw `fetch` bypasses the API client. L109 placeholder "STATION-123" while the server expects a cuid. No guard. | fix |
| `app/(protected)/cases/[caseId]/graph/page.tsx` | 222 | Knowledge Graph Studio | broken | L13-14 `params: { caseId: string }` is destructured synchronously. Next 16 removed sync access (`node_modules/next/dist/docs/.../version-16.md:285`), so `caseId` is `undefined` and every request goes to `/api/graph/undefined/...`. L20-53 five raw `fetch` calls with no `res.ok` check. L64-68 reads `item.data.fullName`; the e2e mock uses `name`. | fix |
| `app/(protected)/cases/[caseId]/page.tsx` | 76 | Case workspace | partial | L30 `useCan(...) \|\| useCan(...)`: the second hook is skipped when the first is true (rules-of-hooks is off in ESLint). L22 path `'/api/cases/{caseId}'` is not in the typed paths (spec has `/api/cases/{id}`); it compiles only because `apiClient` is `any`. L60 links to `/graph?caseId=`, which does not exist. L60-65 `<Link><Button>` nests a button in an anchor. L32-33 every error is shown as "Case not found". | fix |
| `app/(protected)/cases/page.tsx` | 13 | Cases list page | partial | L1 `@ts-nocheck`. Renders `CasesWorkbench`, whose table uses the broken `DataTable`. No guard. | fix |
| `app/(protected)/cdr/page.tsx` | 5 | CDR workspace shell | working | No guard (layout concern). | keep |
| `app/(protected)/error.tsx` | 191 | Error boundary for protected routes | partial | L1 `@ts-nocheck`. L149, L160 `<Button asChild>`: the Base UI button has no `asChild` (it uses `render`), so the prop leaks to the DOM and a `<button>` wraps an `<a>`. L29-30 invent a random "Request ID" and timestamp. Theatrical copy ("CHAIN-OF-CUSTODY PRESERVED"). | fix |
| `app/(protected)/graph-picker/page.tsx` | 64 | Pick a case, go to its graph | working | Sends the user to the broken graph page. No guard. | keep |
| `app/(protected)/home/page.tsx` | 44 | Role dashboard switch | broken | L38-41: 4 type errors (`role` on `never`). At runtime `server/src/dashboard/dashboard.controller.ts:27` calls `AppResponse.ok(res, summary)`, which puts the summary in `message` and leaves `data` null, and `features/dashboard/api/use-dashboard-summary.ts:17` returns the whole envelope, so `data.role` is undefined and the page renders an empty div for every role. ANALYST and FORENSIC_EXPERT have no branch at all. | fix |
| `app/(protected)/layout.tsx` | 107 | Second shell: shadcn `Sidebar` + header | partial | L1 `'use client'`, no session check. L39-105 add a second navigation inside the root `SentinelShell`: fixed sidebar (z-10) under the `NavRail` (z-20), nested `<main>` (L96 here and `components/sentinel/shell/shell.tsx:37`). Overlap deduced from the CSS, not rendered. | rewrite |
| `app/(protected)/ledger/page.tsx` | 93 | Ledger transaction table | partial | L81-83 every row shows a hard-coded green "Verified" badge with no verification. Errors are swallowed and shown as "No transactions". Copy says "Syncing with blockchain...". The endpoint needs `audit:verify`; other roles are bounced to `/forbidden` (missing). | fix |
| `app/(protected)/map/page.tsx` | 24 | Map page (server) | partial | L5-6 comment claims the page is protected by edge middleware; it is not. `await getSession()` result is ignored, with no redirect. | fix |
| `app/(protected)/money/page.tsx` | 5 | Money workspace shell | working | No guard. | keep |
| `app/(protected)/people/[id]/page.tsx` | 14 | Person 360 page | working | Uses `use(params)` correctly. No guard. | keep |
| `app/(protected)/people/page.tsx` | 11 | People index | working | No guard. | keep |
| `app/(protected)/verify/page.tsx` | 30 | "Verify evidence" page | broken | L17-25 two file inputs and a button with no handlers: it does nothing. Labels are hard-coded English although the page imports translations. No guard. | rewrite |
| `app/api/telemetry/route.ts` | 26 | Web-vitals sink | partial | L1 `@ts-nocheck`. POST discards the body and returns 204; GET returns `{status:'ok'}`. No auth, no size limit, nothing stored. Because rewrites are `afterFiles`, this local route wins over the backend for `/api/telemetry`. | fix |
| `app/error.tsx` | 29 | Root error boundary | partial | L26 the retry button is labelled `t('verify')` ("Verify"). | fix |
| `app/favicon.ico` | binary | Icon | working | Default icon. Not opened. | keep |
| `app/global-error.tsx` | 193 | Global error page | partial | L1 `@ts-nocheck`. L25-26 random fake "Request ID" and timestamp. L53 removes `crimenet_session_state`, a key nothing sets. L57 `/login?reason=critical_fault`: nothing reads the param. Theatrical copy ("CRIMENET SENTINEL v2.5"). | fix |
| `app/globals.css` | 174 | Tailwind 4 theme tokens | partial | L10-61 define the Sentinel tokens but none of the shadcn tokens the components use: `muted`, `muted-foreground`, `card`, `popover`, `secondary`, `accent`, `destructive`, `radius`, chart colors. They are defined nowhere (also not in `node_modules/shadcn/dist/tailwind.css`). Usage in `app`, `components`, `features`: `muted-foreground` 662, `bg-muted` 291, `bg-card` 83, `text-destructive` 55, `bg-destructive` 38, `bg-popover` 22, `bg-accent` 20. Those utilities are not generated, so dialogs, sheets, selects and popovers have no background. L13-15 `--font-sans: var(--font-sans)` is self-referential and never defined. L172 repeats a print rule from `styles/print.css`. | fix |
| `app/layout.tsx` | 51 | Root layout: providers + `SentinelShell` | partial | L41 wraps every route, including login and error pages, in `SentinelShell`. L30 has an empty argument where the font variables were; no `next/font` and no `@font-face`, so the app uses the browser default font. L39 renders a `SandboxRibbon` while `shell.tsx:24` renders a different one. | fix |
| `app/not-found.tsx` | 167 | 404 page | partial | L1 `@ts-nocheck`. L117, L136 `<Button asChild>` (not supported). L141 links to `/graph` (missing). L21-23 `Math.random()` and `new Date()` in a `useState` initializer of a client page cause a hydration mismatch and show a fake "Request ID". | fix |
| `app/page.tsx` | 5 | `/` redirects to `/home` | working | None. | keep |

#### 1.3 `components/` except `ui` (21)

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `components/cases/export-dialog.tsx` | 109 | Case export dialog | partial | L86-88 always shows a "Ready" badge. L93 `ledgerTxId \|\| 'pending'`. Calls `'/api/cases/{caseId}/export'`; the spec path is `/api/cases/{id}/export` (hidden by the `any` client). | fix |
| `components/graph/explainability-panel.tsx` | 55 | Graph "why" panel | dead | No importer anywhere. | delete |
| `components/rbac/can-access.tsx` | 22 | `<CanAccess>` wrapper around `useCan` | working | Used once. Renders nothing while permissions load. | keep |
| `components/sensitive/masked-field.tsx` | 74 | Older masked field | dead | Only its own test imports it. Duplicate of `components/sentinel/core/masked-field.tsx`. | delete |
| `components/sensitive/masked-field.test.tsx` | 52 | Test of the dead component | dead | L9-13 mock an API client the component never uses. | delete |
| `components/sentinel/core/avatar-stack.tsx` | 50 | Avatar stack | working | L33 raw `<img>` (lint warning). `motion` component without `"use client"`; safe only because all importers are client components. | keep |
| `components/sentinel/core/classification-badge.tsx` | 30 | Classification label | working | No `"use client"` (same note). | keep |
| `components/sentinel/core/custody-timeline.tsx` | 47 | Custody timeline | working | No `"use client"` (same note). | keep |
| `components/sentinel/core/data-table.tsx` | 89 | Virtualised table used by cases and evidence | broken | L1 `@ts-nocheck`. L23-27 calls TanStack Table v9 `useTable` with v8-style options; the top-level `createCoreRowModel` option is ignored. L75 `row.getVisibleCells()` exists only when `columnVisibilityFeature` is registered (core rows have `getAllCells`), so rendering any row throws a TypeError. Consumers: `features/cases/components/workbench/cases-table.tsx:9`, `features/evidence/components/vault/vault-list.tsx:8`. Verified by reading the installed v9 code, not by running it. | rewrite |
| `components/sentinel/core/empty-state.tsx` | 44 | Empty state | working | No `"use client"` (same note). | keep |
| `components/sentinel/core/filter-bar.tsx` | 75 | Filter chips bar | working | L3 unused `Bookmark` import. Exit animation without `AnimatePresence` never plays. | keep |
| `components/sentinel/core/hash-badge.tsx` | 45 | Hash with copy button | working | L21 clipboard write has no catch. | keep |
| `components/sentinel/core/masked-field.tsx` | 91 | Masked PII field | partial | L38-40 when `onUnmaskRequest` is absent it reveals the value with no authorization and never calls `/api/unmask`, so unmasking is not audited. | fix |
| `components/sentinel/core/risk-chip.tsx` | 30 | Risk chip | working | None. | keep |
| `components/sentinel/core/stat-card.tsx` | 60 | KPI card | working | L37, L50 a positive trend uses the `attention` (amber) color with a `#10b981` fallback. | keep |
| `components/sentinel/core/status-pill.tsx` | 32 | Status pill | working | None. | keep |
| `components/sentinel/shell/classification-banner.tsx` | 28 | Top classification banner | working | L23 `role="banner"` on a div while the page also has a `<header>`. | keep |
| `components/sentinel/shell/command-bar.tsx` | 88 | Top bar + command palette | partial | L54-59 static breadcrumb "CrimeNet / Dashboard" on every page. L10-44, L69 palette items do nothing and the palette cannot be closed (`setOpen` unused, no Escape or Cmd-K handler). L72-75 bell with a fake unread dot and no handler. L79-81 hard-coded avatar "OP". L48 unused `useTheme` and imports. | rewrite |
| `components/sentinel/shell/nav-rail.tsx` | 80 | Left navigation rail | partial | L13-19 link to `/graph` and `/audit`, which do not exist; no RBAC filtering. L69-76 Shortcuts button has no handler. | fix |
| `components/sentinel/shell/sandbox-ribbon.tsx` | 15 | Sandbox ribbon (shell copy) | partial | L4 keyed on `NEXT_PUBLIC_APP_ENV === 'sandbox'`, while `features/core/components/sandbox-ribbon.tsx` is keyed on `NEXT_PUBLIC_SANDBOX_MODE`. Two ribbons, two switches. | delete |
| `components/sentinel/shell/shell.tsx` | 52 | App shell | partial | L19 hard-coded `maxClassification = "SENSITIVE"`, so the banner always reads "OFFICIAL - SENSITIVE". L24 second sandbox ribbon. L38-42 `AnimatePresence` keyed by pathname remounts the page tree on each navigation. | fix |

#### 1.4 `components/ui/` (64, generated shadcn `base-nova` on Base UI)

Used by app code (26):

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `components/ui/badge.tsx` | 52 | Badge | working | 49 importers. | keep |
| `components/ui/button.tsx` | 58 | Button | working | 60 importers. No `asChild`; callers must use `render`. | keep |
| `components/ui/card.tsx` | 103 | Card | working | Uses `bg-card`, an undefined token. | keep |
| `components/ui/checkbox.tsx` | 29 | Checkbox | working | None. | keep |
| `components/ui/dialog.tsx` | 160 | Dialog | working | Uses `bg-popover`, an undefined token (no background). | keep |
| `components/ui/field.tsx` | 238 | Form field parts | working | None. | keep |
| `components/ui/input.tsx` | 20 | Input | working | None. | keep |
| `components/ui/label.tsx` | 20 | Label | working | None. | keep |
| `components/ui/offline-banner.tsx` | 35 | Offline notice | working | L15-18 odd `setTimeout` and indentation. Uses `bg-destructive`, an undefined token. | keep |
| `components/ui/radio-group.tsx` | 38 | Radio group | working | None. | keep |
| `components/ui/scroll-area.tsx` | 55 | Scroll area | working | None. | keep |
| `components/ui/select.tsx` | 201 | Select | working | Popup uses `bg-popover` (undefined). | keep |
| `components/ui/separator.tsx` | 25 | Separator | working | None. | keep |
| `components/ui/sheet.tsx` | 138 | Sheet | working | Uses `bg-popover` (undefined). | keep |
| `components/ui/sidebar.tsx` | 454 | Sidebar | broken | L90 uses the type `SidebarContextProps`, which is neither imported nor exported from `sidebar-context.tsx` (TS2304). L6, L11-12, L20-25, L29 unused imports. | fix |
| `components/ui/sidebar-context.tsx` | 34 | Sidebar context | partial | L12 declares `SidebarContextProps`; the export list at L34 omits it. | fix |
| `components/ui/sidebar-menu.tsx` | 258 | Sidebar menu parts | working | L7-8 imports `Slot` from `@radix-ui/react-slot` (undeclared, unused). L167 `Math.random()` in a state initializer (hydration mismatch in the skeleton). | fix |
| `components/ui/skeleton.tsx` | 13 | Skeleton | working | Uses `bg-muted` (undefined). | keep |
| `components/ui/slider.tsx` | 52 | Slider | working | None. | keep |
| `components/ui/spinner.tsx` | 10 | Spinner | working | None. | keep |
| `components/ui/switch.tsx` | 32 | Switch | working | None. | keep |
| `components/ui/table.tsx` | 116 | Table | working | None. | keep |
| `components/ui/tabs.tsx` | 82 | Tabs | working | Exposes `data-active`, not `data-state`. | keep |
| `components/ui/textarea.tsx` | 18 | Textarea | working | None. | keep |
| `components/ui/toast.tsx` | 234 | Toast | working | 1 importer. | keep |
| `components/ui/tooltip.tsx` | 66 | Tooltip | working | None. | keep |

Not imported by any app or feature code (38). Each compiles; each is unused generated output. Action for all: delete, or keep only the ones the rebuild will use.

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `components/ui/accordion.tsx` | 72 | Accordion | dead | Unused. | delete |
| `components/ui/alert-dialog.tsx` | 187 | Alert dialog | dead | Unused, although `admin/users/page.tsx:67,73` uses `alert()` instead. | keep for the users page fix |
| `components/ui/alert.tsx` | 76 | Alert | dead | Unused. | delete |
| `components/ui/aspect-ratio.tsx` | 22 | Aspect ratio | dead | Unused. | delete |
| `components/ui/attachment.tsx` | 207 | Chat attachment | dead | Unused. | delete |
| `components/ui/avatar.tsx` | 109 | Avatar | dead | Unused (`avatar-stack.tsx` uses a raw `<img>`). | delete |
| `components/ui/breadcrumb.tsx` | 125 | Breadcrumb | dead | Unused (`command-bar.tsx` hard-codes its breadcrumb). | keep for the command bar fix |
| `components/ui/bubble.tsx` | 128 | Chat bubble | dead | Unused. | delete |
| `components/ui/button-group.tsx` | 87 | Button group | dead | Unused. | delete |
| `components/ui/calendar.tsx` | 221 | Calendar (react-day-picker 10) | dead | Unused. | delete |
| `components/ui/carousel.tsx` | 241 | Carousel (embla) | dead | Unused. | delete |
| `components/ui/chart.tsx` | 373 | Recharts wrapper | dead | Unused; chart color tokens undefined. | delete |
| `components/ui/collapsible.tsx` | 21 | Collapsible | dead | Unused. | delete |
| `components/ui/combobox.tsx` | 297 | Combobox | dead | Unused. | delete |
| `components/ui/command.tsx` | 196 | Command palette (cmdk) | dead | Unused (`command-bar.tsx` has its own non-working palette). | keep for the command bar fix |
| `components/ui/context-menu.tsx` | 271 | Context menu | dead | Unused. | delete |
| `components/ui/direction.tsx` | 6 | Direction provider re-export | dead | Unused. | delete |
| `components/ui/drawer.tsx` | 228 | Drawer | dead | Unused. | delete |
| `components/ui/dropdown-menu.tsx` | 268 | Dropdown menu | dead | Imported only by the unused `menubar.tsx`. | delete |
| `components/ui/empty.tsx` | 104 | Empty state | dead | Unused (app uses `sentinel/core/empty-state.tsx`). | delete |
| `components/ui/hover-card.tsx` | 51 | Hover card | dead | Unused. | delete |
| `components/ui/input-group.tsx` | 158 | Input group | dead | Imported only by the unused `combobox.tsx` and `command.tsx`. | delete |
| `components/ui/input-otp.tsx` | 87 | OTP input | dead | Unused; no MFA screen is mounted. | keep if MFA is built |
| `components/ui/item.tsx` | 201 | List item | dead | Unused. | delete |
| `components/ui/kbd.tsx` | 26 | Keyboard key | dead | Unused. | delete |
| `components/ui/marker.tsx` | 71 | Marker | dead | Unused. | delete |
| `components/ui/menubar.tsx` | 280 | Menubar | dead | Unused. | delete |
| `components/ui/message-scroller.tsx` | 131 | Chat scroller | dead | Unused. | delete |
| `components/ui/message.tsx` | 92 | Chat message | dead | Unused. | delete |
| `components/ui/native-select.tsx` | 61 | Native select | dead | Unused. | delete |
| `components/ui/navigation-menu.tsx` | 168 | Navigation menu | dead | Unused. | delete |
| `components/ui/pagination.tsx` | 130 | Pagination | dead | Unused. | delete |
| `components/ui/popover.tsx` | 90 | Popover | dead | Unused. | delete |
| `components/ui/progress.tsx` | 83 | Progress | dead | Unused. | delete |
| `components/ui/questionnaire.tsx` | 324 | Questionnaire | dead | Unused. | delete |
| `components/ui/resizable.tsx` | 50 | Resizable panels | dead | Unused. | delete |
| `components/ui/toggle-group.tsx` | 89 | Toggle group | dead | Unused. | delete |
| `components/ui/toggle.tsx` | 45 | Toggle | dead | Imported only by the unused `toggle-group.tsx`. | delete |

#### 1.5 `hooks`, `i18n`, `lib`, `messages`, `src`, `styles` (11)

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `hooks/use-mobile.ts` | 18 | `useIsMobile` for the sidebar | partial | L6 state starts `undefined`; L8-15 only sets it inside the media-query `change` listener and never once on mount, so a phone is treated as desktop until the viewport crosses 768 px. | fix |
| `i18n/request.ts` | 14 | next-intl request config (cookie locale, no routing) | partial | L7 takes `NEXT_LOCALE` from the cookie with no allow-list; L11 puts it in a dynamic import, so any other value makes every page return 500. Nothing in the app ever sets the cookie (no language switcher), so Hindi is unreachable. | fix |
| `lib/api/client.ts` | 42 | openapi-fetch client + response interceptor | partial | L41-42 `export const apiClient = _apiClient as any` ("Bypass TS 'never' type errors") removes all path, param and response typing. L9-12 any 401 hard-navigates to `/login`; L13-29 any 403 goes to `/forbidden` or `/mfa`, and neither route exists. This fires for background queries too. L2 imports `./generated-types.js`. L4 `baseUrl: '/'`. | fix |
| `lib/api/generated-types.ts` | 3975 | openapi-typescript output | partial | L3966-3973 `components { schemas: never; ... }` because `server/openapi.json` has an empty `components.schemas`. Response bodies are untyped. Paths missing from the spec although the server mounts them: `/api/dashboard/*`, `/api/invited-users`, `/api/inquiries`, `/api/search`, `/api/watermark`, health. No script regenerates the file. | rewrite (regenerate) |
| `lib/hooks/use-can.ts` | 31 | `usePermissions`, `useCan` | working | L10 unwraps the envelope correctly. L26 `caseId` filter has no effect: the server never returns `caseId`. L19 returns `false` while loading, so gated UI flashes empty. Resource names match the server `Resource` type. | keep |
| `lib/hooks/use-can.test.tsx` | 33 | Test of `useCan` | partial | L13-21 mocks `useQuery` wholesale; only the array filter is tested. | fix |
| `lib/utils.ts` | 6 | `cn()` | working | None. | keep |
| `messages/en.json` | 58 | English strings | working | 44 keys; all 32 usages resolve. Most of the UI is hard-coded English outside these files (only 8 files use translations). | keep |
| `messages/hi.json` | 58 | Hindi strings | working | Same 44 keys as English. Unreachable (see `i18n/request.ts`). | keep |
| `src/lib/api-types.ts` | 154 | Old openapi-typescript output (1 path) | dead | No importer. `@/*` maps to `./*`, so `src/` is outside the alias and is an orphan directory. | delete |
| `styles/print.css` | 221 | Print styles | working | Imported at `app/layout.tsx:3`. | keep |

#### 1.6 `public/` (12)

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `public/file.svg` | small | create-next-app asset | dead | Unreferenced. | delete |
| `public/globe.svg` | small | create-next-app asset | dead | Unreferenced. | delete |
| `public/next.svg` | small | create-next-app asset | dead | Unreferenced. | delete |
| `public/vercel.svg` | small | create-next-app asset | dead | Unreferenced. | delete |
| `public/window.svg` | small | create-next-app asset | dead | Unreferenced. | delete |
| `public/maplibre-gl-worker.mjs` | minified, 19 KB | MapLibre worker, set at `features/map/components/map-view.tsx:26` | broken | Imports `./maplibre-gl-shared.mjs`, which is not in `public/`; the worker module fails to load. Also no `public/tiles/` although the default tile URL is `/tiles/india.pmtiles`. Linted by ESLint (46 warnings). | fix (copy the shared chunk in a build step) |
| `public/fonts/Inter-Regular.woff2` | binary | Font | dead | No `@font-face` or `next/font/local` references any font file. | fix (wire up) |
| `public/fonts/Inter-Medium.woff2` | binary | Font | dead | Same. | fix (wire up) |
| `public/fonts/Inter-SemiBold.woff2` | binary | Font | dead | Same. | fix (wire up) |
| `public/fonts/Inter-Bold.woff2` | binary | Font | dead | Same. | fix (wire up) |
| `public/fonts/JetBrainsMono-Regular.woff2` | binary | Font | dead | Same. | fix (wire up) |
| `public/fonts/NotoSansDevanagari-Regular.ttf` | binary | Font | dead | Same; a TTF, not WOFF2. | fix (wire up) |

#### 1.7 `__tests__/` and `e2e/` (18)

None of these were run. "Would fail" below is from reading the code.

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `__tests__/components/data-table.test.tsx` | 60 | DataTable test | dead | L7-25 replaces the component under test with a mock, so the v9 crash is never exercised. | rewrite |
| `__tests__/components/hash-badge.test.tsx` | 29 | HashBadge test | partial | L14 `expect(querySelector(...)).toBeDefined()` passes for `null` too. | fix |
| `__tests__/components/masked-field.test.tsx` | 48 | Sentinel MaskedField test | partial | Could not confirm it passes with `AnimatePresence mode="wait"` in jsdom. | keep |
| `__tests__/components/u8-infrastructure.test.tsx` | 197 | Tour, help, theme, ribbon tests | partial | L1 `@ts-nocheck`; mocks `DataTable`. | fix |
| `__tests__/contrast.test.ts` | 72 | Color contrast test | broken | L2 imports `css-what`, which is not installed and not used, so the suite fails at import. Checks hard-coded hex values, not the real CSS. | fix |
| `__tests__/features/cases/cases-workbench.test.tsx` | 219 | Cases workbench test | partial | L1 `@ts-nocheck`; mocks `DataTable`. | fix |
| `__tests__/features/dashboard/dashboards.test.tsx` | 286 | Dashboard components test | partial | Fixtures typed as `DashboardSummary`, which is `never`; unnoticed because tests are excluded from `tsc`. Feeds the components the flat shape the real endpoint does not return. | fix |
| `__tests__/features/map/map-core.test.tsx` | 145 | Map config test | partial | L75-84 assert only `typeof === 'string'`. | fix |
| `__tests__/features/security/approvals-inbox.test.tsx` | 115 | Approvals inbox test | partial | Asserts canned names ("Insp. Vikram Sharma", "FIR-2024-KA-0912") with no API mock: the production component renders built-in mock data. | rewrite |
| `__tests__/features/security/ledger-explorer.test.tsx` | 105 | Ledger explorer test | partial | Asserts the static text "INTACT & SYNCHRONIZED". The component path reaches the undefined `MOCK_ANCHORED_OBJECTS` (`features/security/components/ledger/ledger-utils.tsx:114`); may throw. | rewrite |
| `__tests__/features/security/security.test.tsx` | 87 | Audit page tabs test | partial | Mocks every child; tests only tab switching. | fix |
| `e2e/a11y-axe.spec.ts` | 158 | axe scans | broken | L1 `@ts-nocheck`. L95 visits `/graph?caseId=`, which does not exist. `/home` redirects to `/login` because browser route mocks cannot satisfy the proxy cookie check. | rewrite |
| `e2e/evidence-vault.spec.ts` | 65 | Evidence vault flow | broken | L27 visits `/viewer`, which does not exist. Most assertions sit inside `if (visible)`. | rewrite |
| `e2e/helpers/mock-routes.ts` | 341 | `page.route` API mocks | partial | L1 `@ts-nocheck`. Mocks `/api/security/**` and a `/api/people` list that the server does not have; dashboard and permissions bodies are flat, not in the `{success,message,data}` envelope. | rewrite |
| `e2e/map-offline.spec.ts` | 88 | Offline map test | broken | L34-36 fills email and password inputs; the login form is Google-only. | rewrite |
| `e2e/review-flow.spec.ts` | 20 | Review flow | dead | L18 `expect(true).toBeTruthy()`. | delete |
| `e2e/u7-everyday-screens.spec.ts` | 468 | Everyday screens | partial | L354-386 expect canned PII (`8912-4412-9901`, "RESTRICTED - P22 CLEARANCE REQUIRED") in People 360: the production component ships canned data (`features/people/components/people-360-profile.tsx`). | rewrite |
| `e2e/visual-regression.spec.ts` | 159 | Screenshots | broken | L1 `@ts-nocheck`. L43 visits `/graph?caseId=`. L145-153 catch screenshot mismatches and write into `e2e/screenshots`, so it cannot fail. | rewrite |

### 2. Root causes of the type errors

`client-tsc.log`: 123 errors (TS2339 x108, TS7006 x10, TS2304 x2, TS2307 x1, TS2353 x1, TS7053 x1).

| # | Root cause | Errors | Where | Fix |
|---|---|---|---|---|
| 1 | `components['schemas']` is `never`. `server/openapi.json` (OpenAPI 3.0.0, 92 paths) has an empty `components.schemas`, so `lib/api/generated-types.ts:3966-3973` emits `schemas: never`. `features/dashboard/api/use-dashboard-summary.ts:5` (`components['schemas']['DashboardSummary']`) and `features/security/api/use-audit-stats.ts:5` (`...['AuditStats']`) index into it. Every property read on the result is "does not exist on type 'never'", and callbacks over those values become implicit `any`. | 115 | `app/(protected)/home/page.tsx` 4; `features/dashboard/components/admin-dashboard.tsx` 11, `audit-dashboard.tsx` 22, `inspector-dashboard.tsx` 26 (24 TS2339 + 2 TS7006), `supervisor-dashboard.tsx` 26 (22 + 3 TS7006 + 1 TS7053); `features/security/components/overview/chain-integrity-card.tsx` 1, `security-stats.tsx` 25 (24 + 1 TS7006) | Either register the server Zod schemas as named components (the server already has `dashboardSummaryResponseSchema` in `server/src/dashboard/dashboard.schemas.ts`), add the dashboard routes to the spec and regenerate; or define the two types in the client (a hand-written discriminated union on `role`). Add a `gen:api` script, since `openapi-typescript` is installed but nothing runs it. |
| 2 | Untyped raw `fetch`. `features/timeline/components/unified-timeline.tsx:56-64` returns `res.json()` (`any`) from the query, so `rawEvents` (L68) is `any` and the callbacks at L86, L108, L114 have implicit-`any` parameters. | 3 | `unified-timeline.tsx` 86, 108, 114 | Type the query: `useQuery<TimelineEvent[]>` or annotate `rawEvents`. |
| 3 | Type not exported. `components/ui/sidebar.tsx:90` uses `SidebarContextProps`; it is declared at `components/ui/sidebar-context.tsx:12` but missing from the export list at L34 and not imported. | 1 | `sidebar.tsx(90,38)` | Export the type and import it in `sidebar.tsx`. |
| 4 | Missing module. `features/cases/hooks/use-cases.ts:3` imports `@/lib/api/error`; `lib/api/` holds only `client.ts` and `generated-types.ts`. This is the only unresolved local import in the client. | 1 | `use-cases.ts(3,26)` | Create `lib/api/error.ts` with the `AppError` type, or drop the import. |
| 5 | Deleted mock still referenced. `features/security/components/ledger/ledger-utils.tsx:114` uses `MOCK_ANCHORED_OBJECTS`, which is defined nowhere. It is also a runtime ReferenceError. | 2 | `ledger-utils.tsx(114,20)` and `(114,49)` | Replace with data from the ledger API. |
| 6 | Object does not match its type. `features/security/components/approvals/approvals-inbox.tsx:245` sets `averageLatencyHours`, which `ApproverQualityMetrics` does not have. | 1 | `approvals-inbox.tsx(245,40)` | Align the type and the literal. |

What keeps the count at 123 instead of higher: `lib/api/client.ts:41-42` casts the client to `any`; 21 files have `@ts-nocheck`; tests are excluded from `tsc`. After fixing cause 1, remove the cast. New errors will appear, for example the `{caseId}` paths in `app/(protected)/cases/[caseId]/page.tsx:22` and `components/cases/export-dialog.tsx`, where the spec says `{id}`.

### 3. Page and route inventory

Guarding as it really is: `proxy.ts:53` redirects to `/login` only for `/home` and `/workspace` (`features/auth/lib/auth-routes.ts:7-10`), and only by checking that a session cookie exists. `app/(protected)/layout.tsx` is a client component with no session check. `requireAuth` exists in `features/auth` but no page calls it. Every page below marked "none" renders its shell for a signed-out visitor; only the backend API calls are refused.

| Route | File | Type | Guard | Renders |
|---|---|---|---|---|
| `/` | `app/page.tsx` | server | none | `redirect('/home')` |
| `/login` | `app/(auth)/login/page.tsx` | server | `unauth()` sends signed-in users to `/home`; proxy does the same on cookie presence | `LoginForm` (Google sign-in only), inside the full app shell |
| `/home` | `app/(protected)/home/page.tsx` | client | proxy cookie check | `useDashboardSummary('me')`, then Inspector, Supervisor, Audit or Admin dashboard. Nothing for ANALYST and FORENSIC_EXPERT. Currently renders empty for all roles (envelope bug). |
| `/cases` | `app/(protected)/cases/page.tsx` | client | none | `CasesWorkbench` |
| `/cases/[caseId]` | `app/(protected)/cases/[caseId]/page.tsx` | client | none | Case header, `AgentChatPanel`, `CaseWorkspaceTabs`, `ExportDialog` (behind `useCan('caseExport', ...)`) |
| `/cases/[caseId]/graph` | `app/(protected)/cases/[caseId]/graph/page.tsx` | client | none | Knowledge Graph Studio: `GraphEngine`, navigation, filters, inspector, analytics, time slider. Broken: `caseId` is undefined. |
| `/graph-picker` | `app/(protected)/graph-picker/page.tsx` | client | none | Case select, then `/cases/{id}/graph` |
| `/map` | `app/(protected)/map/page.tsx` | server | none (`getSession()` result ignored) | `MapView` |
| `/people` | `app/(protected)/people/page.tsx` | client | none | `PeopleIndex` |
| `/people/[id]` | `app/(protected)/people/[id]/page.tsx` | client | none | `People360Profile` |
| `/cdr` | `app/(protected)/cdr/page.tsx` | server | none | `CdrWorkspace` |
| `/money` | `app/(protected)/money/page.tsx` | server | none | `MoneyWorkspace` |
| `/ledger` | `app/(protected)/ledger/page.tsx` | client | none (API needs `audit:verify`) | Table of `GET /api/ledger/tx-history` |
| `/verify` | `app/(protected)/verify/page.tsx` | server | none | Static form with no behaviour |
| `/admin/users` | `app/(protected)/admin/users/page.tsx` | client | none (server enforces admin) | better-auth admin list, ban, revoke; `/api/invited-users` |
| `/admin/audit-log` | `app/(protected)/admin/audit-log/page.tsx` | client | none | Tabs: `ChainIntegrityCard`, `SecurityStats`, `AuditExplorer`, `ActivityViews`, `InsiderInbox`, `ApprovalsInbox`, `RandomReviewQueue`, `LedgerExplorer` |
| `/api/telemetry` | `app/api/telemetry/route.ts` | route handler | none | POST returns 204 and stores nothing; GET returns `{status:'ok'}` |
| `/api/:path*` | `next.config.ts:9-16` | rewrite | backend | Proxied to `${BACKEND_URL}/api/:path*`, including `/api/auth/*` |
| error pages | `app/error.tsx`, `app/global-error.tsx`, `app/(protected)/error.tsx`, `app/not-found.tsx` | client | n/a | Error and 404 screens |

Routes that code links to but that do not exist:

| Route | Linked from |
|---|---|
| `/graph` | `components/sentinel/shell/nav-rail.tsx:16`, `app/not-found.tsx:141`, `app/(protected)/cases/[caseId]/page.tsx:60`, `e2e/a11y-axe.spec.ts:95`, `e2e/visual-regression.spec.ts:43` |
| `/audit` | `components/sentinel/shell/nav-rail.tsx:18` |
| `/forbidden`, `/mfa` | `lib/api/client.ts:17-27` |
| `/workspace` | `features/auth/lib/auth-routes.ts:7-10` |
| `/cases/new`, `/cases/export` | `features/cases` (other auditor's scope) |
| `/viewer` | `e2e/evidence-vault.spec.ts:27` |

Auth client versus server: `features/auth/lib/auth-client.ts:4-6` registers only `adminClient()` and no `baseURL` (it relies on the same-origin rewrite). The server (`server/src/lib/auth.ts`) enables `bearer`, `admin`, `twoFactor`, `passkey` and `genericOAuth` with cookie prefix `crimenet` and secure cookies. So the client cannot perform MFA, passkey or OIDC flows, and `features/auth/components/mfa-interstitial.tsx` and `session-timeout-dialog.tsx` are never mounted.

next-intl: cookie-based, no locale routing. `next.config.ts:4` plugin path, `i18n/request.ts` and the provider in `app/layout.tsx` are a valid next-intl 4 setup. The gaps are the unvalidated cookie and the missing language switcher.

### 4. Top defects by severity

#### Blocker

1. `next.config.ts:6,13`: undefined `BACKEND_URL` produces an invalid rewrite and stops `next build` (also the Docker build and CI, which set no env). Give it a default for dev and fail with a clear message in production.
2. `lib/api/generated-types.ts:3966-3973` with `features/dashboard/api/use-dashboard-summary.ts:5` and `features/security/api/use-audit-stats.ts:5`: `schemas: never` causes 115 of the 123 type errors (section 2, cause 1).
3. `components/ui/sidebar.tsx:90` + `components/ui/sidebar-context.tsx:12,34`, `features/cases/hooks/use-cases.ts:3` (missing `@/lib/api/error`), `features/security/components/ledger/ledger-utils.tsx:114` (`MOCK_ANCHORED_OBJECTS`), `features/security/components/approvals/approvals-inbox.tsx:245`, `features/timeline/components/unified-timeline.tsx:86,108,114`: the remaining 8 type errors.
4. `app/(protected)/cases/[caseId]/graph/page.tsx:13-14`: synchronous `params` in Next 16; `caseId` is undefined and all graph requests go to `/api/graph/undefined/...`. Use `params: Promise<{caseId: string}>` with `use(params)`.
5. `app/(protected)/home/page.tsx:38-41` with `server/src/dashboard/dashboard.controller.ts:27` and `features/dashboard/api/use-dashboard-summary.ts:17`: the summary is sent as `message`, `data` is null, and the hook does not unwrap the envelope. The home page is empty for every role.
6. `components/sentinel/core/data-table.tsx:23-27,75`: TanStack Table v9 misuse; `row.getVisibleCells()` is not available, so the cases table and the evidence vault list throw on first render.
7. `proxy.ts:53` + `features/auth/lib/auth-routes.ts:7-10` + `app/(protected)/layout.tsx:1`: only `/home` is guarded. All other "protected" pages render without a session.
8. `Dockerfile:6,10,16`: build has no env, expects `.next/standalone` that is never produced, and the healthcheck flag does not exist.
9. `public/maplibre-gl-worker.mjs`: imports the missing `./maplibre-gl-shared.mjs`; the map worker cannot load. No `public/tiles/` either.

#### Major

10. `app/globals.css:10-61`: the shadcn color and radius tokens are not defined, so more than 1200 utility usages produce no CSS (no backgrounds on dialogs, sheets, selects; no muted text color). `app/globals.css:13-15` + `app/layout.tsx:30`: fonts are never loaded; `public/fonts/*` is unused.
11. `lib/api/client.ts:41-42`: the client is cast to `any`. `lib/api/client.ts:9-29`: 401 and 403 hard-navigate to `/login`, `/forbidden` and `/mfa`; the last two do not exist.
12. `.env.example:1` + `features/auth/lib/auth-server.ts:11`: empty `NEXT_PUBLIC_APP_URL` breaks the server-side session fetch used by `/login` and `/map`.
13. `app/layout.tsx:41` + `app/(protected)/layout.tsx:39-105`: two shells and two navigations stacked; the login and error pages get the full app chrome.
14. `features/auth/lib/auth-client.ts:4-6`: only `adminClient()`; server has `twoFactor`, `passkey`, `genericOAuth`.
15. `components/sentinel/shell/command-bar.tsx:10-81`: palette that does nothing and cannot be closed, static breadcrumb, fake notification dot, hard-coded avatar. `components/sentinel/shell/nav-rail.tsx:13-19`: links to `/graph` and `/audit`. `components/sentinel/shell/shell.tsx:19`: hard-coded classification.
16. `app/(protected)/verify/page.tsx:17-25`: page is a non-functional stub.
17. `app/(protected)/ledger/page.tsx:81-83` and `components/cases/export-dialog.tsx:86-88`: hard-coded "Verified" and "Ready" badges that claim checks nobody ran.
18. `app/(protected)/admin/users/page.tsx:65-74,100-102`: three of six roles missing, `alert()`, no error handling or refresh.
19. `app/not-found.tsx:117,136` and `app/(protected)/error.tsx:149,160`: `<Button asChild>` is not supported by the Base UI button; hidden by `@ts-nocheck`. Fake request ids at `app/not-found.tsx:21-23`, `app/(protected)/error.tsx:29-30`, `app/global-error.tsx:25-26`.
20. `app/(protected)/cases/[caseId]/page.tsx:30`: conditional hook call; `:60` dead link.
21. `components/sentinel/core/masked-field.tsx:38-40`: reveals PII without an authorization call or audit record.
22. `i18n/request.ts:7,11`: unvalidated locale cookie in a dynamic import; Hindi cannot be selected.
23. `package.json:5-11`: no test, e2e, typecheck or type-generation scripts. Undeclared imports: `css-what`, `@testing-library/react-hooks` (not installed), `@radix-ui/react-slot`, `@deck.gl/layers` (transitive only).
24. Tests: `__tests__/contrast.test.ts:2` fails at import; `__tests__/components/data-table.test.tsx:7-25` tests a mock; `e2e/review-flow.spec.ts:18` asserts `true`; `e2e/visual-regression.spec.ts:145-153` swallows failures; `e2e/map-offline.spec.ts:34-36` uses a password login that does not exist; several e2e specs visit routes that do not exist. Two tests assert canned data that ships in production components (`approvals-inbox`, `people-360-profile`).
25. `PATTERNS.md` and `README.md`: describe files and guard layers that do not exist; README is boilerplate.

#### Minor

26. `hooks/use-mobile.ts:8-15`: never sets the initial value.
27. `app/(protected)/admin/audit-log/page.tsx:32-38`: `data-[state=active]` classes do not match Base UI (`data-active`); "(X3)" in a tab label.
28. `app/error.tsx:26`: retry button labelled "Verify".
29. `eslint.config.mjs:10-24`: four rules off; `public/**` not ignored.
30. `components/ui/sidebar-menu.tsx:7-8,167`: unused undeclared import; `Math.random()` in a state initializer.
31. `components/sentinel/shell/sandbox-ribbon.tsx:4` versus `features/core/components/sandbox-ribbon.tsx`: two ribbons on two env vars.
32. `lib/hooks/use-can.ts:19,26`: `false` while loading; `caseId` filter has no effect.
33. `app/api/telemetry/route.ts`: accepts and drops anything; no limit.
34. `.dockerignore:3,6-7`, `playwright.config.ts:11`, `vitest.setup.ts:14-18`: stale or incomplete config.
35. Dead files to remove: `src/lib/api-types.ts`, `components/sensitive/*`, `components/graph/explainability-panel.tsx`, five `public/*.svg`, and up to 38 unused `components/ui/*` files.
36. `features/providers/query-provider.tsx:16`: `staleTime` is 4 s while its comment says 30 s (seen while cross-checking; other auditor's scope).

### 5. Not verified

- No test, build or dev server was run by this audit. Pass or fail of vitest and Playwright suites is inferred from the code.
- The TanStack Table crash and the missing-token styling were established by reading installed package code and CSS, not by rendering.
- The visual overlap of the two shells was deduced from class names.
- Whether the tag `oven/bun:1.3.14-distroless` exists, and whether a standalone `server.js` runs under bun.
- The response shape of the ledger service behind `/api/ledger/tx-history`.
- Secure cookies and the OAuth callback through the `/api` rewrite on plain `http://localhost`.
- `.next/types` route validation (no `.next` directory was present).
- `lib/api/generated-types.ts` body and the class strings of 41 `components/ui` files were not read line by line (see section 0).

## Audit F — `client/features` (150 files, 26,644 lines)

Scope: every file under `client/features`, read in full. Contracts checked against `server/src/routes/*.ts`, the controllers/services they call, `server/openapi.json`, `client/lib/api/*`, `client/messages/*.json`, and (where present) `client/node_modules`.
Read-only audit: nothing was installed, built or run. Line numbers refer to the files on branch `fix/full-repair` at commit `1a7ea66`.

Conventions used below

- "envelope" = the server's `AppResponse` body `{ success, message, data }` (`server/src/types/app-response.ts`). `openapi-fetch` returns `{ data: <envelope>, error, response }`, so the payload is at `res.data.data`.
- "global 403 redirect" = `client/lib/api/client.ts:13-29` sends the browser to `/forbidden` on ANY 403 from `apiClient` (and to `/login` on any 401). A panel whose role lacks one permission therefore throws the user out of the whole page.
- `apiClient` is exported `as any` (`client/lib/api/client.ts:42`), so no path, param or response is type-checked anywhere in `features/`.
- Status: working = does what it claims against the real server; partial = renders, but part of it is fake/broken; broken = crashes, cannot load real data, or shows invented data as real; dead = not reachable from any route.

### 1. File table

| File | Lines | Purpose | Status | Defects (concrete, with line numbers) | Action |
|---|---|---|---|---|---|
| dashboard/api/use-dashboard-summary.ts | 23 | TanStack Query hook for `GET /api/dashboard/summary` | broken | L5 `components['schemas']['DashboardSummary']` resolves to `never` because `lib/api/generated-types.ts:3967` has `schemas: never` (root cause of 89 of the 123 tsc errors: 85 in the four dashboards + 4 in `app/(protected)/home/page.tsx`). L17 returns the whole envelope cast to `DashboardSummary`, not `data.data`. Server side makes it worse: `server/src/dashboard/dashboard.controller.ts:27` calls `AppResponse.ok(res, summary)` so the summary lands in `message` and `data` is `null`. Net result at runtime: `data.role` is `undefined`, home page renders an empty `<div>`. Route is also missing from `server/openapi.json`. | fix (hand-written discriminated union type + unwrap `data.data`; server must pass a message string) |
| dashboard/components/admin-dashboard.tsx | 66 | Admin home dashboard | broken | All 11 type errors come from `DashboardSummary = never`. L14 `invites` destructured, never shown. L46 trend "1 from last week" is hard-coded. L24 `actionLabel="Initialize System"` with no `onAction` = dead button. Server fills `activeToday`, `mfaAdoption`, `queueDepth`, `providerStatus`, backup dates with constants (`dashboard.service.ts:157-167`), so the cards show invented values even once wired. L33/L57 `toLocale*String()` without IST time zone (other dashboards use `Asia/Kolkata`). | fix |
| dashboard/components/audit-dashboard.tsx | 153 | Audit-logger home dashboard | broken | 22 type errors, same cause. L36-47: zero alerts AND zero tripwires shows an "empty" state with a dead "Verify Ledger Integrity" button and hides chain status. `auditChainIntact` is a server constant `true` (`dashboard.service.ts:145`), `reviewQueueCompletion` constant 100, `medium`/`low` constant 0: displayed as real. | fix |
| dashboard/components/inspector-dashboard.tsx | 204 | Inspector home dashboard | broken | 26 type errors, same cause (incl. TS7006 at L100, L189). L32-43: no open cases hides the whole dashboard (pipeline, access requests, notices) behind a dead "Create New Case" button. L26 `accessRequests` only counted. `evidenceReadiness` is 0 or 100 only on the server. Server sends this payload with `role: 'ANALYST'` / `'FORENSIC_EXPERT'` for those roles (`dashboard.service.ts:30-32`); `app/(protected)/home/page.tsx:38-41` matches none of the four role strings, so two of six roles get a blank home page. | fix |
| dashboard/components/supervisor-dashboard.tsx | 208 | Supervisor home dashboard | broken | 26 type errors, same cause (incl. TS7053 at L117). L41 dead "Review All Station Cases" button. L134 prints `requester.station` which the server fills with the station id, not a name. Queue rows are not clickable (no link to the approvals inbox). `urgency` is always `'ROUTINE'`, `warrantsAwaiting` 0, `approvalQuality` 100/0, `recentIncidents` [] from the server. | fix |
| security/api/use-audit-stats.ts | 17 | Hook for `GET /api/audit/stats` | partial | L5 `components['schemas']['AuditStats']` = `never` (root cause of the 26 errors in `security-stats.tsx` / `chain-integrity-card.tsx`). Unwrap at L13 (`data?.data`) is correct. L15 polls every 10 s; each poll runs 9 counts + a raw query and writes an audit row (`withAudit('READ')`). | fix (local `AuditStats` interface, 30-60 s interval) |
| security/api/use-audit-tail.ts | 47 | SSE hook for `GET /api/audit/tail` | broken | L34-37 `onerror` calls `source.close()`, which disables EventSource auto-reconnect; the comment says the opposite. After the first network blip the UI says "Reconnecting SSE..." for ever. L19 keep-alive check is dead code (SSE comments never reach `onmessage`). Server side: `AuditLog.seq` is `BigInt` and there is no BigInt JSON serializer in `server/src`, so `JSON.stringify(newLogs)` at `audit.routes.ts:48` throws on every tick (caught, logged) and no event is ever sent. L4 `any[]`. | fix |
| security/components/overview/security-stats.tsx | 419 | KPI cards + recharts for audit stats | partial | 25 type errors from `AuditStats = never`. Runtime works against the real endpoint. L167 `100 - parseFloat(denialRate)` prints float noise (e.g. `99.90000000000001% OK`) and "100% OK" with zero events. L208 badge "REAL-TIME SPARKLINE" on 10 s polling. L94-111 `topAccessedCases` / `topActors` are always `[]` on the server (`audit-stats.service.ts:55-56`), so the two cards always show the "No outlier" reassurance text. No error state: a failed query renders zeros as if real. | fix |
| security/components/overview/chain-integrity-card.tsx | 263 | Chain status card + "verify now" | partial | L60 type error (same cause). L96 `isChainHealthy` is `true` until a verify fails, so "CHAIN INTACT" (L135) and "100% VALIDATED" (L201) show before any check. L206 fake genesis `0x0000..` (server genesis is the string `GENESIS`). L179/L191 show `lastVerificationTime` / `lastExternalCheckpoint`, which the server invents (`new Date()` and now-1h, `audit-stats.service.ts:37-38`). L72 treats `{status:'empty'}` as "verified". L51 `refetch` unused. `GET /api/audit/verify` loads the whole audit table on every click. | fix |
| security/components/activities/activity-views.tsx | 100 | "Activity Views" tab (heatmap, swimlanes, ledger) | broken | L13-18 heatmap is `Math.random()` data rendered as real activity. L86-96 the other two tabs are placeholder sentences. No API call (server has `GET /api/insider/heatmap`). L5 `TabsContent` imported, unused. | rewrite (or remove the tab) |
| security/components/alerts/insider-inbox.tsx | 98 | Insider-threat alert inbox | broken | L15-21 query is a stub returning two hard-coded alerts (`INS-001`, `INS-042`); the comment says so. `GET /api/insider/alerts` exists and is never called. L35-42, L87 buttons have no handlers. L75 conflicting `w-full w-16`. | rewrite |
| security/components/review/random-review-queue.tsx | 46 | Random review queue | broken | 100 % hard-coded: L20 "3 Pending", L24-41 three identical fake samples (`INS-024`, `CS-293`). No endpoint on the server for this. Button L38 has no handler. | delete (until a server endpoint exists) |
| security/components/explorer/types.ts | 122 | Audit log view types | working | Matches Prisma `AuditLog` / `ActorType` / `Outcome`. `seq` typed `number or string` but the server sends neither (BigInt, see above). `AuditAction` ends in `or string`, which collapses the union. | keep |
| security/components/explorer/audit-explorer.tsx | 396 | Audit log explorer (filters, virtual list, live tail) | broken | L73: sends the "Actor" chip (`USER` / `SYSTEM` / `SERVICE`) as `userId`, so any actor filter returns nothing. L70: sends action values (`BREAK_GLASS`, `TRIPWIRE_HIT`, `CASE_UPDATE`, ...) that the server's zod enum rejects (`audit.routes.ts:62` allows only CREATE/READ/UPDATE/DELETE/SEARCH/EXPORT/LOGIN/LOGOUT) so the request fails with a validation error. L73-81: every error is swallowed and turned into `[]`, so the user sees "No matching audit logs found". No `page` / `pageSize` sent: only the newest 20 rows are ever loaded, no pagination. Server-side `res.json` of rows containing BigInt `seq` throws, so the list is likely always empty (verify with server audit). L66 `filters.outcome` is in the query key but never sent. L207-218 `useTable(...)` result is discarded: TanStack Table is imported for nothing. L310-326 header is a separate `<table>` from the body, columns do not line up. L381 "Append-Only Chain Verified" is a constant. L384 says "Polling mode" but nothing polls. L79 comment mentions "verified offline logs" that do not exist. | fix |
| security/components/explorer/audit-filter-bar.tsx | 321 | Filter chips and inputs | partial | Works as a controlled component. L45-55 action list does not match what the server accepts (see explorer). Unused imports L8, L10, L14, L16. L100 `h-4.5` fine in Tailwind 4. | fix (action list from server enum) |
| security/components/explorer/audit-table-row.tsx | 173 | One audit row | working | L46 `key` inside the component is a no-op. L152 prints "valid" when a row has no hash. | keep |
| security/components/explorer/audit-detail-drawer.tsx | 329 | Row detail sheet | working | L42-45 hooks are before the early return (correct). Unused imports L5, L10-12, L17. L104 "HIGH PRIORITY INCIDENT" for every DENIED row. | keep |
| security/components/explorer/audit-proof-view.tsx | 281 | Per-entry hash proof | broken | L90-98: result is `valid` whenever `entryHash.length === 64`, even when the recomputed hash does not match: tampering can never be reported. L50 floors `createdAt` to whole seconds while the server hashes `getTime() / 1000` unfloored (`audit.routes.ts:133`), so the local hash can never match a real row. L61 uses `''` for a missing `prevHash`, server uses `'GENESIS'`. L76 calls the full-chain verify endpoint for a single-row check. L148 invented `GENESIS_ANCHOR_000...` string. L190 "Zero-Knowledge Integrity Proof" is not what this is. `crypto.subtle` (L65) is unavailable on plain-HTTP LAN origins. | rewrite |
| security/components/explorer/audit-diff-viewer.tsx | 178 | before/after JSON diff | working | Unused imports L4 (`ArrowRight`). | keep |
| security/components/approvals/types.ts | 146 | View models for approvals inbox | broken | Invented shapes. Server `GET /api/access-requests` returns Prisma `AccessRequest` rows with `requester: {id, name}` and `items[].evidenceFile: {id, originalFileName}`; none of `requester.badgeNumber / rank / station / linkedCase`, `items[].originalFileName / fileSize / originatingCaseNumber`, `approvalSteps`, `requiresTwoApprovers` exist. Same for `ExpiringGrantData` (`userName`, `userBadge`, `fileName`, ...) and `BreakGlassReviewData` (no endpoint at all). | rewrite from the server shapes |
| security/components/approvals/approvals-inbox.tsx | 394 | Approvals inbox (requests, grants, break-glass) | broken | L245 TS2353: props `{averageLatencyHours, approvalRate, overrideRate, rank}` do not match `ApproverQualityMetrics`; panel prints `undefinedm`, `undefined%`. L97-157 `handleDecideRequest` only edits the query cache and then announces "decision recorded with cryptographic MFA signature" (L155): `POST /api/access-requests/{id}/items/{itemId}/decide` is never called. L184-196 revoke is cache-only ("Active sessions severed"): `DELETE /api/access-requests/grants/{id}` never called. L199-217 break-glass verdict cache-only. L80 `GET /api/access/break-glass` does not exist (404, swallowed). L64 `grants/mine` returns the caller's OWN grants, not grants to supervise. L233-236 `r.requester.badgeNumber.toLowerCase()` / `linkedCase.caseNumber` throw on real rows as soon as the user types in search. L49, L52, L65, L81: all failures become `[]`, so an outage shows "Inbox Zero Achieved" (L347). L114, L134-135 hard-coded "You" names and badge `KA-SUP-9001`. | rewrite |
| security/components/approvals/request-card.tsx | 187 | One pending request card | broken | L89, L93 `request.requester.linkedCase.caseNumber` throws `TypeError` on any real server row (no `linkedCase` on `requester`). L141 passes `request.approvalSteps` (undefined on real data) into the stepper. L149 "Logged in immutable chain / Cryptographic sign-off" is decoration. L55 `.replace('_',' ')` replaces only the first underscore. | rewrite with types |
| security/components/approvals/request-detail-dialog.tsx | 431 | Per-item decision dialog | broken | L54 early `return null` BEFORE `useState` at L57, L70, L73: rules-of-hooks violation (the rule is switched off in `eslint.config.mjs`). When the dialog closes (`request` goes back to `null`) React throws "Rendered fewer hooks than expected". State is also initialised once, so a second request would show the first one's decisions. L115 awaits a cache-only function; L406 "Cryptographic MFA sign-off required" but no MFA step exists in the client. | rewrite (split inner component keyed by `request.id`) |
| security/components/approvals/approver-quality-panel.tsx | 191 | Approver metrics panel | broken | Receives wrong-shaped props (see inbox L245) so every number is `undefined`. L44 "Tier 1 Vigilance" and L122 "0 unjustified breaches" hard-coded. No server endpoint supplies these metrics. | delete (or rebuild when the server has metrics) |
| security/components/approvals/sla-countdown.tsx | 107 | SLA countdown badge | working | L36 minutes are unbounded (`1440:00 remaining` for a 24 h SLA). One 1 s interval per card. | keep |
| security/components/approvals/two-approver-stepper.tsx | 113 | Approval chain display | broken | L19 `steps.length` / L36 `steps.map` throw when `steps` is undefined, which it always is with real server rows. Server has no per-step data in the list response. | rewrite with types |
| security/components/approvals/expiring-grants-list.tsx | 314 | Grants table + revoke dialog | broken | L48-51 `g.userName.toLowerCase()` etc. throw on the first real grant (server rows have `evidenceFile.originalFileName`, no `userName` / `userBadge` / `fileName` / `originatingCaseNumber`). L190 divides by `grant.maxViews` (may be null/0). L261 promises "immediate cryptographic invalidation" for a cache-only action. L72 `now` is frozen at mount. | rewrite with types |
| security/components/approvals/break-glass-reviews-table.tsx | 335 | Break-glass review table | dead | Always receives `[]` because its only data source is a non-existent endpoint. Verdict is cache-only. L88 cites "SOP Section 14" as fact. | delete (until a server endpoint exists) |
| security/components/ledger/types.ts | 33 | Ledger view types | partial | Shape is a guess at the external ledger service response; not verifiable from this repo. | fix after confirming ledger service shape |
| security/components/ledger/ledger-utils.tsx | 116 | Formatters + normaliser for ledger rows | broken | L114 `MOCK_ANCHORED_OBJECTS` is not defined anywhere (TS2304): `ReferenceError` the moment the API returns one transaction (L74 returns early only for an empty list). L103 `verified: true` for every row. L100-101 invented signature / signer defaults. L104 default case id `CASE-REG-01`. L105 hard-coded checkpoint root. L106-109 the same two fake Merkle siblings on every row. L90, L95-99 invented seq / ids / zero hashes when fields are missing. | rewrite |
| security/components/ledger/ledger-explorer.tsx | 452 | Ledger explorer tab | broken | Crashes via `normalizeTransactions` on real data (above). L40-44 initial state claims `intact: true, checkedCount: 1428` before any request. L151 "INTACT & SYNCHRONIZED" is a constant. L187 `?? 1428`, L194 fake root, L209 `delhi-police-node-01` hard-coded. L94-110 `handleVerifyObject` ignores the response (`verified: false`) and any error, waits 500 ms and marks the row verified. L112-134 chain verify: any failure reports `intact: true`; range fixed to 1..1500. L53 `res.error` never checked. `GET /api/ledger/proof/{id}` exists and is not used; the dialog shows the fake proof instead. Needs `audit:verify`; other roles hit the global 403 redirect. | rewrite |
| security/components/ledger/merkle-proof-dialog.tsx | 192 | Merkle proof dialog | broken | L176 shows "Merkle Proof Valid & Untampered" unconditionally; "Re-Verify" always succeeds (see explorer). L130-140 renders the fake sibling hashes. | rewrite |
| cases/hooks/use-cases.ts | 65 | React Query hooks for case list / detail / create / update | dead | L3 `import { AppError } from '@/lib/api/error'`: the module does not exist (`client/lib/api/` holds only `client.ts` and `generated-types.ts`) = TS2307, one of the 123 errors. No file imports this hook. L7-15 `Case` type (title, description, severity) does not match the server Case (firNumber, firYear, offenseType, narrative, status, classification, legalHold, occurredAt, registeredAt). Path template `/api/cases/{caseId}` while OpenAPI says `{id}`. Returns the envelope, not the payload. | delete (the workbench has its own queries) |
| cases/components/case-workspace-tabs.tsx | 66 | Tab strip of a case workspace (Overview, Evidence, People, Graph, Review) | partial | `useCan` is false while permissions load, so tabs pop in after first paint. Classes `data-[state=active]:flex` are Radix names; `components/ui/tabs.tsx` is Base UI (`data-active`), so the class never applies. L9 comment "stubbing for now". No CDR, Money, Timeline or Map tab although those features exist. People tab is a one-line placeholder. | fix |
| cases/components/overview/case-overview.tsx | 158 | Overview tab: header + AI brief + entities + journal + health + linked cases | broken | L22-36 query swallows every error (returns null), then L41-107 fills the header with demo values: FIR `104`/2026, `Mehrauli Police Station`, `PS-DL-04`, `South Delhi`, state always `Delhi`, classification default `SENSITIVE`, dates 2026-09-18/19, offence `BNS-103(1) Murder / Syndicate`. Server `findById` returns the bare Case row (no `policeStation`, no `offenceSections`), so the station name, district and the three BNS sections (L55-83) are ALWAYS the fake ones, and L84-106 the three officers (Insp. Vikram Rathore, ACP Ananya Sharma, SI Rajesh Verma) are hard-coded for every case. L109-112 `handleEntitySelect` only `console.log`s. Children get only `caseId`, so all five render their built-in demo data. Same case query is duplicated in `app/(protected)/cases/[caseId]/page.tsx` with a different key. | rewrite (render only server fields; show an error state) |
| cases/components/overview/ai-brief.tsx | 344 | "AI case brief" card with citations | broken | 100% canned. L75-153 `defaultData`: invented brief, model name `CrimeNet CRAG Agentic v2 (LangGraph + Pinecone Hybrid)`, grounding score 0.98, suspect "Rajesh @ Raju Pehelwan", vehicle DL 01 AB 8844, IMEI, bank account, 4 citations with made-up SHA-256 values flagged `verified: true`. No API call. L157-168 "Regenerate" is a 1.5 s `setTimeout`. L292 "CRAG Grounded" pill is constant. L331 `window.location.hash = '#evidence'` does nothing (tabs are not hash driven). Shown identically on every case. | rewrite against `POST /api/nl-query` (or remove until a brief endpoint exists) |
| cases/components/overview/case-header.tsx | 299 | Case header (FIR, station, sections, officers, classification) | partial | Presentational, but falls back to fake data: L93-97 three fake officers, L122-152 three fake BNS sections, L213 `Insp. Vikram Rathore` as lead, L192 `new Date()` as registration date. Unused imports (BadgeAlert, FileText). | fix (remove fallbacks, show "not recorded") |
| cases/components/overview/case-health.tsx | 339 | "Case health" card: tasks, pending reviews, pipeline status | broken | 100% canned. Defaults `openTasksCount = 4`, `pendingReviewsCount = 2`, `evidenceIntegrityScore = 100`. L66-107 four fake tasks with fake names. L110-139 fake pipeline rows ("All 44 hashes intact on ledger", "spaCy 3.7.4", latencies). L186 "2 due today" and L203 "Pipeline Uptime 99.9%" are literals. "Mark completed" changes local state only. `openTasksCount` prop is never used. No API call; no task endpoint exists on the server. | delete or rewrite (integrity from `POST /api/evidence/:id/verify`, reviews from entity-resolution) |
| cases/components/overview/case-journal.tsx | 390 | Case journal / fact list with add-entry form | broken | L66-117 four fake entries with fake hashes rendered as `verified` (L359). Never calls the real endpoints `GET /api/cases/:caseId/journal`, `POST /api/cases/:caseId/facts`, `POST /api/facts/:id/:action`. L142-144 builds a 40-hex string with `Math.random()` and L241 labels it "Immutable cryptographic hash generated on submit". New entries live in component state only (lost on reload); author is the literal `Investigating Officer`. Filter chips leave out QUERY and HYPOTHESIS. | rewrite against the memory routes |
| cases/components/overview/entities-strip.tsx | 335 | "Key Entity Dossier" strip (people, phones, accounts, vehicles) | broken | 100% canned. L80-165: the caller never passes `people`/`phones`/`accounts`/`vehicles`, so every case shows the same 3 people, 2 phones, 2 accounts and 2 vehicles (incl. a named "protected" sexual-offence victim, phone numbers, IMEI, account number). `caseId` is unused. Buttons "Profile", "CDR View", "Trace", "Sightings" call `onSelectEntity`, which the parent only logs. L226 `p.aliases?.length &&` renders a stray `0` for an empty array. Server has no case-entities endpoint (only `GET /api/people/:id`). | rewrite after a server endpoint exists; until then delete from the overview |
| cases/components/overview/linked-cases.tsx | 389 | Linked cases + "blind hits" with access-request dialog | broken | 100% canned. L86-140 two fake accessible cases (`case-99`, `case-104`; "Open Case" navigates to `/cases/case-99` = "Case not found") and two fake blind hits with real-looking duty-desk phone numbers. L125/L138 hold strings `/api/access-requests?targetCase=bh-201` that are never called. L148-153 "Submit Formal Request" only sets local state and shows "Request Sent"; nothing is posted, although the dialog says the request "records an audit log". `orderRef` is collected and dropped. The real endpoints (`POST /api/search/cross-scope`, `POST /api/access-requests`) are not used. Many unused imports. | rewrite |
| cases/components/overview/index.ts | 7 | Barrel | dead | Nothing imports the barrel (`case-workspace-tabs` and `case-overview` import the files directly). | delete |
| cases/components/tabs/evidence-tab.tsx | 24 | Evidence tab: loads the case's evidence and shows the vault | broken | L13 returns `res.data?.data` (already `{ items }`), then L20 reads `evidenceList?.data?.items` = always `undefined`, so the vault is always empty. Correct: `evidenceList?.items`. `isError` and `refetch` are read but unused: a failed load looks like "no evidence". Server list is capped at 50 with no paging. | fix |
| cases/components/tabs/graph-tab.tsx | 27 | Link to the graph page of the case | working | None found. Route `/cases/[caseId]/graph` exists. | keep |
| cases/components/tabs/people-tab.tsx | 9 | People tab | broken | Stub: one sentence of placeholder text, `caseId` unused. | rewrite (needs a server "people of a case" endpoint) |
| cases/components/tabs/review-tab.tsx | 82 | Entity-resolution review queue for a case | broken | Server `listCandidates` returns `{ total, page, limit, candidates }` and ignores `caseId`. L39 treats `entityCandidates.data` as the array, so the badge reads "undefined Pending" and the list always says "No pending entity resolutions". Correct: `res.data.data.candidates`, plus a server-side case filter. L25/L33 raw `fetch` POST with no body and no JSON header: the server handler reads `req.body.reason`, and under Express 5 `req.body` is `undefined` without a body (expected 500, not run). Raw `fetch` also skips the 401/403 handling in `apiClient`. L75-78 placeholder text "Visual design for face match built in U3." | rewrite |
| cases/components/workbench/cases-workbench.tsx | 272 | Cases list page: filters, table/board switch, bulk actions | partial | List unwrap is right (`{ data, total, page, pageSize, totalPages }`), but no `page`/`pageSize` is sent, so only the first 20 cases ever show and there is no pagination. L174 "N Active" counts every status. `CaseRecord` fields `title`, `severity`, `priority`, `evidenceReadiness`, `assignedTo`, `owner` do not exist on the server, so "My Cases" and "High Severity" are always 0 and "Needs Review" relies on `?? 50`. L216/L231 push `/cases/new` and L244 `/cases/export?ids=`: neither route exists, both resolve to `[caseId]` = "Case not found". L148-152 bulk update fires N parallel PATCHes, failures only `console.error`. `onBulkClassificationUpdate` is not passed, so "Restrict" does nothing. A failed list query shows the onboarding empty state instead of an error. L123 lint warning (ternary as statement). | fix |
| cases/components/workbench/cases-table.tsx | 275 | Virtualised cases table with keyboard navigation and bulk bar | partial | L186 readiness `?? 45`: every row shows an invented "45%" evidence readiness; severity is always "low"; assignee is always the fake "PS" avatar (L211). L97-123 adds a `window` keydown listener that takes j/k/x/Space/Enter/Ctrl+A/Escape for the whole page (also while typing outside an input check - verify the guard). L87 bulk permission decided by a client-side role list, not `useCan`. L246 "Restrict" is a no-op. L91 lint warning. Columns typed `any[]`. | fix |
| cases/components/workbench/cases-board.tsx | 359 | Kanban board by case status with drag and drop | partial | L232 readiness `?? 40`: an invented "40%" bar on every card. L301 severity always "low"; L244 fake "Station Team / PS" avatar. Drag to another column sends PATCH `{status}`; the server accepts it, but moving to ARCHIVED should use `POST /api/cases/:id/archive` (check the status transition rules in `case.validation`). No optimistic update or error toast: a rejected move silently snaps back after refetch. L251 `as any` on the drag handler because `motion.div` `onDragStart` is the motion gesture type, not the HTML drag event; native `draggable` plus motion `layout` on one element is fragile. Seven unused icon imports. | fix |
| cases/components/workbench/cases-filters.tsx | 307 | Saved-view chips, search box, status and classification selects | partial | Works as a controlled component. L139 `replace("_", " ")` is fine for the current values. Views "My Cases", "High Severity", "Needs Review" depend on fields the server does not send (see workbench), so their counts are wrong. L72 picking "Restricted" sets `classification` and it stays set after leaving the view. `staleDays` in the state is never editable. Classes `h-8.5`, `py-0.2` are not Tailwind defaults (`py-0.2` is ignored). Filtering is client-side over one page of 20 rows; the server-side `status`/`classification`/`search` query params are not used. Unused imports (Check). | fix |
| cases/components/workbench/empty-state.tsx | 172 | Empty states for the cases list | partial | L148 `window.location.href = "/cases/new"` and the workbench callback both go to a route that does not exist. Copy states as fact "Neo4j graph analysis", "immutable audit logs active". Type `onboarding` is declared and never handled separately. Unused imports (ArrowRight). | fix (wire to a real create-case dialog: `POST /api/cases`) |
| cases/components/workbench/index.ts | 5 | Barrel | working | Used by `app/(protected)/cases/page.tsx`. | keep |
| agent-chat/components/agent-chat-panel.tsx | 223 | Chat panel in the case workspace (question box, file attach, approval card) | partial | Renders and sends. L119-127 citation chips `[C1]`/`[G1]` only `console.log`. L141 "Save as Note/Fact (PROPOSED)" only `console.log` (real endpoint `POST /api/cases/:caseId/facts` unused). L130-137 clarify badges have no click handler. `cragGrade`, `notFoundInEvidence`, `ambiguousNames` are never set by `use-agent-chat` (only by the dead `use-agent-sse`), so those blocks never show. L73-84 handles proposal types LinkPersonToEvidence / LinkPersonToPerson / LinkPersonToAsset / ImportCsv, but the server sends `ProcessEvidence` for an attached file (`nl-query.controller.ts:76`): the approval card body is empty. L24 `useCan('graphWrite','write')` only changes a label; the send button stays enabled for roles the server rejects (route needs `graph:proposeWrite`; ANALYST / FORENSIC_EXPERT / ADMIN get 403 on every message). L12 `useSession` and L4 `ChatMessage` imported, unused. All text hard-coded English although `messages/*.json` has an `AgentChat` namespace. | fix |
| agent-chat/hooks/use-agent-chat.ts | 149 | Mutations for `POST /api/nl-query/chat` and `/chat/:threadId/resume` | broken | L78 the answer is thrown away: the bubble shows only `Found N result(s)` plus the Cypher text; `data.data.results[0].answer` (what the server stores as the assistant reply, `rag/workflow.ts:193`) is never rendered, so the chat never answers a question. L98-120 `resumeMutation` has no `onError`: when resume fails (route needs `graph:approveWrite`, which INSPECTOR does not have, so an inspector can propose but never approve) the card stays and the input stays locked for the session. L57 if `pendingApproval` is present but `undefined` the code falls to "Found 0 result(s)". Raw `fetch`, so no 401 redirect; every failure is the one string "Failed to send message" (server message dropped). `setThreadId` never used: no "new conversation", no history load (`GET /api/cases/:caseId/threads`, `GET /api/threads/:id/messages` exist). | fix |
| agent-chat/hooks/use-agent-sse.ts | 68 | "Streaming" chat hook | dead | Not imported anywhere. 100% simulated: four `setTimeout`s (L35-58) walk fake stages and push a canned answer ("...seen at the location [C1]...", `cragGrade: 0.9`, `ambiguousNames: ['Rahul']`). L29 the real `EventSource('/api/nl-query/${threadId}/stream')` is a comment; that route does not exist on the server. `saveAsFact` only logs. | delete |
| agent-chat/components/agent-chat-panel.test.tsx | 42 | Vitest: citation chips render as buttons | working | Tests only the chip rendering with everything mocked; does not mock `@/features/auth/lib/auth-client` (creates a real better-auth client in jsdom). Not run by me. | keep |
| agent-chat/hooks/use-agent-chat.test.tsx | 83 | Vitest: payloads of the two mutations | broken | L1 `// @ts-nocheck`. L3 imports `@testing-library/react-hooks`, which is not in `package.json` nor in `node_modules`: the file fails at import. The mocked `useMutation` calls `onSuccess({}, arg)`, which would throw on `data.data.pendingApproval` if `mutate` were ever called. | fix (drop the unused import) |
| auth/index.ts | 17 | Barrel for the auth feature | partial | Mixes client code (`LoginForm`, `authClient`) with server-only code (`getSession`, `requireAuth`, `unauth` import `next/headers`). Safe today only because the single importer (`app/(auth)/login/page.tsx`) is a server component; any client component that imports from `@/features/auth` breaks the build. `Error401`, `Error403`, `MfaInterstitial`, `SessionTimeoutDialog` are not exported. | fix (split into client and server entry points) |
| auth/hooks/use-session.ts | 1 | Re-export of `useSession` | working | Only used through the barrel; every other file imports `auth/lib/auth-client` directly. | keep |
| auth/lib/auth-client.ts | 27 | better-auth React client | partial | L4-6 only `adminClient()`. Server enables `twoFactor`, `passkey`, `genericOAuth` and extra user fields `role`, `policeStationId` (`server/src/lib/auth.ts:58-101`); the client has no `twoFactorClient()`, no `passkeyClient()` and no `inferAdditionalFields`, so `session.user.role` is untyped (hence `(session?.user as any)?.role` across the app) and there is no way to enrol or verify MFA although the server answers 403 `MFA_REQUIRED` when `REQUIRE_MFA=true`. L10-27 dead commented example. No `baseURL`: relies on the Next rewrite of `/api/auth/*`. | fix |
| auth/lib/auth-routes.ts | 24 | Route constants + `isProtectedRoute` used by `proxy.ts` | broken | L7-10 `protectedRoutes` = `/home` and `/workspace` only. `/workspace` does not exist; `/cases`, `/map`, `/people`, `/cdr`, `/money`, `/ledger`, `/verify`, `/graph-picker`, `/admin/*` are NOT gated by the proxy, so a signed-out visitor gets the full shell and page chrome (with the canned demo data of the features) before the first API 401 bounces them to `/login` without `callbackUrl`. | fix (gate everything except `/login`) |
| auth/lib/auth-server.ts | 24 | Server-side `getSession()` via HTTP to own origin | partial | L11 `process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000"`: `.env.example` ships `NEXT_PUBLIC_APP_URL=` (empty), `??` keeps the empty string, and `fetch("/api/auth/get-session")` throws in Node ("Failed to parse URL") = 500 on `/login`. Use the `BACKEND_URL` directly, or `or` instead of `??`. No try/catch: backend down = crash instead of "signed out". L2 value import of the React client into a server module just for a type (should be `import type`). | fix |
| auth/lib/require-auth.ts | 13 | `requireAuth()` redirect helper | dead | Never called (no page or layout uses it; `(protected)/layout.tsx` is a client component with no session check). | keep and use it in a server layout |
| auth/lib/unauth.ts | 11 | Redirect signed-in users away from `/login` | working | Depends on `getSession` (see above). Duplicates the proxy rule. | keep |
| auth/components/login-form.tsx | 139 | Google sign-in card | working | `signIn.social({ provider: 'google', callbackURL })` matches the server (Google is the only method). Works only if the server `BETTER_AUTH_URL` is the browser origin (the Next app); the server `.env.example` leaves it empty (not verified at run time). L62-66 stray chat text left inside a comment. Text hard-coded English. "Terms of service and privacy policy" have no links. | keep |
| auth/components/sign-out-button.tsx | 39 | Sign-out button | dead | Not mounted anywhere (the sidebar in `(protected)/layout.tsx` calls `signOut` itself). Code itself is correct. | keep or delete |
| auth/components/mfa-interstitial.tsx | 361 | Step-up MFA screen (TOTP / hardware key / recovery code) | dead | Not mounted: there is no `/mfa` route although `lib/api/client.ts:18` redirects there on `MFA_REQUIRED`. L118 posts to `/api/auth/mfa/verify`, which does not exist (better-auth twoFactor is `/api/auth/two-factor/verify-totp` and `/verify-backup-code`). L128-131 fail-open: `.catch(() => null)` then `if (res && !res.ok)` means a network error counts as SUCCESS ("Clearance token issued. Access granted"). L104-111 the "hardware" method has no check at all and no WebAuthn call. L148-153 "Resend Push" does nothing. L352 footer literally says "FIPS 140-2 LEVEL 3 SIMULATED". | rewrite with `twoFactorClient` and mount at `/mfa` |
| auth/components/session-timeout-dialog.tsx | 354 | Idle-timeout warning with "extend" and "quick re-auth" | dead | Not mounted. L123 `GET /api/auth/keep-alive` does not exist; the error is swallowed and the dialog closes as if the session was extended (server idle limit `SESSION_IDLE_MINUTES` still expires it). L142 posts `{ password }` to `/api/auth/sign-in/email`: e-mail/password login is not enabled on the server and no e-mail is sent; a network error is treated as success (L147-160). L101-108 calls `handleTimeout()` (sign-out + navigation) inside a state updater (runs twice in Strict Mode). L346 claims "No form progress will be lost". | rewrite (extend = `authClient.getSession()`; drop password re-auth) |
| auth/components/error-pages/error-401.tsx | 193 | 401 screen | dead | Not mounted (no route renders it; 401 goes straight to `/login`). L34/L36 `Math.random()` and `new Date()` in `useState` initialisers of an SSR-rendered client component = hydration mismatch, and the "Trace Request ID" is invented in the browser, not the server `x-request-id`. L140-148 and L160-169 `<Button><Link>` nests an anchor inside a button (invalid; only the text is clickable). L45 sends `returnUrl`, but the login form reads `callbackUrl`. `/login?switch=true` is not handled. `useEffect`, `ShieldAlert`, setters unused. | fix and mount, or delete |
| auth/components/error-pages/error-403.tsx | 234 | 403 screen with "request elevation" | dead | Not mounted: there is no `/forbidden` route although `lib/api/client.ts:21,26` sends every 403 there, so each permission error ends on the 404 page. L51-64 "Request Clearance Elevation" is an 800 ms `setTimeout`, then L171-174 claims "A notification was dispatched to the Case Supervisor"; L157 claims the event "has been recorded in the immutable audit trail". Same fake request id, hydration and `<Button><Link>` problems as error-401. L193 class `variant-default` does not exist. | fix and mount at `/forbidden` (wire to `POST /api/access-requests`), remove false claims |
| auth/components/error-pages/index.ts | 2 | Barrel | dead | No importer. | keep once the pages are mounted |
| evidence/components/vault/vault-orchestrator.tsx | 174 | Evidence vault shell: grid / list / timeline switch, selection bar | partial | Mounted by `cases/components/tabs/evidence-tab.tsx`, which always passes an empty array (see that row). L22 `filters` state has no UI that ever adds a filter, so the filter bar and "Clear Filters" are unreachable; L27 comment "Very basic mock filter matching". L84-89 "Export" and "Add to Cart" buttons have no `onClick`. No upload button although `upload-wizard` exists. `onItemClick` is never passed to grid/list, so an item cannot be opened. | fix |
| evidence/components/vault/vault-grid.tsx | 127 | Evidence card grid + `EvidenceItem` type | broken | L14-24 `EvidenceItem` (title, sourceType DOCUMENT/IMAGE/VIDEO/AUDIO, classification, status info/success/warning/error, duplicates, quarantine, occurredAt) does not match the server row `EvidenceFile` (originalFileName, declaredMimeType, sourceType FIR/CDR/BANK_STATEMENT/..., processingStatus UPLOADED..QUARANTINED, classification nullable, uploadedAt, no occurredAt). With real rows: title blank, L118 `ClassificationBadge level={null}` throws (`config[level]` is destructured without a guard in `components/sentinel/core/classification-badge.tsx:19`) = the tab crashes. L88 thumbnail `/api/evidence/{id}/tile/1` without `?token=`: the server answers 400 "Viewer token required" (`evidence.controller.ts:199`); a single-use token from `GET /api/evidence/:id/viewer-session` is needed per tile, and every failed request still writes an `EVIDENCE_VIEW_TILE` audit row. | rewrite (map server fields; no thumbnail or a real thumbnail endpoint) |
| evidence/components/vault/vault-list.tsx | 140 | Evidence table view | broken | Same type mismatch and same token-less tile URL (L69). L126 `new Date(getValue())` is fine for `uploadedAt`. Columns typed `any[]`; L12 `ColumnDef` import unused. Depends on `components/sentinel/core/data-table.tsx`, which is `// @ts-nocheck` and calls TanStack Table 9 `useTable` with an option `createCoreRowModel` that v9.2.4 does not have and without `features` (not verified at run time). | rewrite |
| evidence/components/vault/vault-timeline.tsx | 54 | Evidence timeline view | partial | L31 actor is the literal "System / User" (comment: placeholder). Uses `uploadedAt` only; `occurredAt` does not exist on the server. Real custody data (`GET /api/evidence/:id/timeline`) is not used. | fix |
| evidence/components/upload/upload-wizard.tsx | 263 | Drag-and-drop evidence upload with stage tracking | dead | Not imported anywhere. 100% fake: L30-48 `uploadFileInitial` builds a `FormData`, never sends it, waits 1 s and returns `ev_<random>`; only a file whose name contains "virus" "fails". L44 suggests "Bodycam Video" for any image. L58-73 the "timeline poll" returns three hard-coded stages every 2 s (real call is a comment). No `caseId` prop, so it could not call `POST /api/evidence/cases/:caseId` even if wired. Progress jumps 0, 50, 100 by constants. `useMutation`, `useEffect`, `X`, card header imports unused. So the application has NO way to upload evidence except a chat attachment. | rewrite |
| evidence/components/upload/import-wizard.tsx | 160 | CDR / bank CSV column-mapping wizard | dead | Not imported anywhere. 100% fake: L27 file columns are the literals "Col A (Phone)"...; L30-40 preview returns two canned CDR rows after 1 s (also for `fileType="bank"`, where every cell then shows "-"); L42-46 "Commit Import" is a 1.5 s timer followed by "Data has been successfully imported and indexed". Real endpoints `POST /api/evidence/:id/import/preview` and `/import/commit` exist and are only in comments. | rewrite |
| evidence/components/upload/processing-ring.tsx | 104 | Status ring icon | dead | Only used by the dead upload wizard. Class `animate-spin-slow` is not defined in Tailwind 4 defaults (check `globals.css`). Otherwise fine. | keep |
| evidence/components/cart/access-request-cart.tsx | 258 | Cart + justification form for cross-station access requests | dead | Not imported anywhere. L70 posts to `/api/access/requests`: no such route (real: `POST /api/access-requests`). Body does not match `createAccessRequestSchema` (`server/src/access/access.schemas.ts:38`): sends `itemIds` + `requestMode`, server wants `items: [{ evidenceFileId, requestedLevel }]`; purpose codes INVESTIGATION / PROSECUTION / INTELLIGENCE are not in the server enum (ACTIVE_INVESTIGATION, INTELLIGENCE_GATHERING, COURT_PROCEEDINGS, ...); urgency HIGH / IMMEDIATE are not valid (ROUTINE, URGENT); `linkedCaseId` must be a cuid, the placeholder teaches "CAS-2026-904". L55/L78/L84 all toasts are commented out: success and failure are both silent (`console.error` only). L35 selection is initialised once and ignores items added later. Base UI `Select` has no `required`. | rewrite |
| evidence/components/detail/detail-drawer.tsx | 186 | Evidence detail drawer (hashes, metadata, entities, links, notes) | dead | Not imported anywhere. Uses `useState` with no `"use client"`. Props do not match the server: classification UNCLASSIFIED / CONFIDENTIAL / SECRET / TOP SECRET (server: ROUTINE / SENSITIVE / RESTRICTED), hashes md5 / sha1 (server stores sha256 + sha512). L180 "Save Notes" has no handler. Hard-coded gray palette instead of theme tokens. | rewrite against `GET /api/evidence/:id` |
| evidence/components/integrity/custody-panel.tsx | 101 | Chain-of-custody list | dead | Not imported anywhere. Presentational and correct; `date-fns` is installed. Says "Immutable audit log" as a fixed label. Duplicates `components/sentinel/core/custody-timeline.tsx`. | delete (keep one of the two) |
| evidence/components/integrity/integrity-verifier.tsx | 118 | "Verify integrity" button | dead | Not imported anywhere. Fabricates the verdict: L26 real call is a comment; L30 `Math.random() > 0.1` decides "Integrity Verified" (90%) or "Integrity Compromised" (10%); L33 link to the made-up host `https://ledger.crimenet.local/proof/{id}`. (Server `POST /api/evidence/:id/verify` itself answers "Verification triggered (placeholder)" with `verified: true`, `evidence.controller.ts:309`.) | rewrite after the server verify is real |
| evidence/components/viewer/secure-viewer.tsx | 153 | Page viewer with thumbnails, face boxes, OCR / EXIF | dead | Not imported anywhere. `useState` with no `"use client"`. L39/L54 tile URLs carry `?watermark=true&thumb=true`, which the server ignores, and no `token`, so every tile is a 400. L53 and L86 `<Image fill>` inside parents with no size / no `relative`: the main page would render 0x0. No session handling for the single-use viewer token (one token per tile). `type` prop unused. | rewrite |
| evidence/components/viewer/viewer-chrome.tsx | 91 | Frame around the viewer (views left, expiry, download) | dead | Not imported anywhere. `useState` with no `"use client"`. L50-58 "Enhanced Copy" switch only adds CSS `contrast-125 saturate-110` and shows a badge "AI Enhanced". L53 `data-[state=checked]` is a Radix attribute (Base UI switch uses `data-checked`). L63 "Download Original" has no handler (real: `GET /api/evidence/:id/download-working-copy`). L86 "CrimeNet Secure Viewer v2.1" literal. | rewrite |
| evidence/hooks/use-evidence.ts | 59 | Hooks for citations / offsets / face boxes / EXIF of an evidence file | dead | Not imported anywhere. All four paths are invented: `GET /api/cases/{caseId}/evidence/{evidenceId}/citations`, `/offsets`, `/face-boxes`, `/exif` exist neither in the server routes nor in `openapi.json` (L8 comment: "Assuming ... is the U5 standard hook path"). Hidden from the compiler by `apiClient as any`. | delete |
| map/components/map-view.tsx | 446 | Command map: MapLibre GL 6 + deck.gl 9 overlay, layer manager, toolbar, time bar, side panel | broken | (1) L26 `setWorkerUrl('/maplibre-gl-worker.mjs')`: the file in `client/public` is the v6.11.2 worker, whose first statement is `import ... from "./maplibre-gl-shared.mjs"`; `maplibre-gl-shared.mjs` is NOT in `public/`, so the worker module fails to load (404) and no vector tile can be parsed. Fix: copy both `maplibre-gl-worker.mjs` and `maplibre-gl-shared.mjs` from `node_modules/maplibre-gl/dist` (postinstall), or drop `setWorkerUrl` and let the bundler resolve the worker. (2) `public/tiles/` does not exist: no `india.pmtiles`, no `/tiles/fonts`, no `/tiles/sprites` (see `docs/map-tiles.md`), so the basemap is an empty dark rectangle even with a working worker. (3) L147-152 incidents, jurisdictions, trails come from endpoints that do not exist (404 turned into `[]`), so the Incidents, Heatmap, Jurisdiction, Trails layers and "Fit to jurisdiction" can never show anything; `tower-sectors` and `hotspots` toggles have no layer at all. Only H3 zones are real. (4) L122 `currentTime` starts at "now" = `timeRange.to`, so Play stops in the first frame (L275-277, `setIsPlaying(false)` inside a state updater); the scrubber filters nothing (only the never-enabled TripsLayer reads it) and rebuilds every deck layer each frame. (5) L290-318 snapshot: `canvas.toDataURL()` on a WebGL canvas created without `canvasContextAttributes: { preserveDrawingBuffer: true }` gives a blank image, and the deck overlay (default non-interleaved = its own canvas, despite the header comment "one WebGL context") is not in it; L310 `POST /api/audit/snapshot` does not exist, the failure is swallowed, so the "audited export" is not audited. (6) L136-139 draw polygon / circle / measure are state flags nothing reads. (7) L432 `cases={[]}`: the side panel says "No cases visible to you in this area" for every click. (8) L110 `useState(detectWebGL)` differs between server and client when WebGL is off (hydration warning). L323-329 handles `Polygon` only, not `MultiPolygon`. | rewrite the data wiring; keep the MapLibre/deck scaffolding |
| map/components/layer-manager.tsx | 223 | Layer toggle list with opacity sliders and legend | working | `Switch size="sm"` and `Slider` props exist in `components/ui`. L43-74 `DEFAULT_LAYER_IDS` / `defaultIconForLayer` are never used (map-view passes `icon: null`). L217 "Data recency: last 30 days" is a literal. Opacity slider is shown for layers that have no opacity state (jurisdiction, tower-sectors, hotspots): moving it does nothing. | keep |
| map/components/map-panel.tsx | 238 | Side panel for a clicked cell / incident | partial | Presentational and correct, but always receives `cases=[]` and `isLoading=false`; `coordinate` and `uncertainty` are never passed. L121 `replace('_', ' ')` replaces the first underscore only. | keep (wire data) |
| map/components/map-toolbar.tsx | 230 | Search box, draw / measure / 3D / theme / export buttons, coordinate read-out | broken | L76 `fetch('/api/map/geocode?q=')`: no such route; the 404 is silent, so search never returns anything. It also expects a bare array, not the `{success,message,data}` envelope, and items `{name,lat,lng}` while `use-map-data.ts` declares `{label,longitude,latitude}`. L168 `onSelect` is an empty function (the comment says map-view pans; it does not). Draw and measure buttons only flip a highlight. | fix (needs a geocode endpoint or remove the box) |
| map/components/time-controls.tsx | 285 | Date range, offence select, station box, play/speed/scrubber | broken | L201 the offence `Select` starts with value `''` (no matching item = empty trigger); choosing "All offenses" sets `'ALL'`, which map-view sends as `offenseType=ALL`, and the server filters on that literal string (`map.controller.ts:30`) = zero zones. L41-51 offence list is hard-coded, not from `GET /api/offences`. L220-225 "Station ID" free text is sent on every keystroke as `jurisdiction` together with `windowDays=30`, which makes the server recompute live scores and upsert the cache per keystroke. Date range only affects the non-existent incidents call; zones always use 30 days. Play does nothing useful (see map-view). | fix |
| map/components/webgl-fallback.tsx | 100 | Table shown when WebGL is missing | working | Fine. Column title "Recorded At" shows `computedAt`. | keep |
| map/hooks/use-map-data.ts | 157 | Queries: zones, incidents, jurisdictions, trails, geocode | partial | `GET /api/map/zones` is real and the unwrap `res.data?.data` is right. L76 `/api/map/incidents`, L103 `/api/map/jurisdictions`, L123 `/api/map/trails`, L143 `/api/map/geocode` do not exist on the server (only `/zones` is mounted, `server/src/routes/map.routes.ts`); the code casts the path `as never` and converts 404 into an empty result, which hides the gap. `sampleSize` is not returned by the server. `useMapGeocode` is unused. The global 403 handler redirects to the missing `/forbidden` page for roles without `map:read`. | fix (delete the four fake hooks or build the endpoints) |
| map/hooks/use-map-layers.ts | 194 | Builds deck.gl layers (H3, scatter, heatmap, GeoJSON, trips) | partial | deck.gl 9.4 classes and props used exist. L8 imports `@deck.gl/layers`, which is not in `package.json` (only reachable through the `deck.gl` umbrella = phantom dependency). L149-150 `getDashArray` / `dashJustified` do nothing without `PathStyleExtension`. L173 `currentTime` is passed as Unix milliseconds (about 1.8e12): deck.gl uses 32-bit floats for timestamps, so trail animation would be wrong; use offsets from the range start. L181-193 `currentTime` in the memo deps recreates all layers each animation frame. `onClusterClick` declared, unused; no clustering. | fix |
| map/hooks/use-map-zones.ts | 34 | Older zones hook | dead | Not imported; duplicate of `useMapZones` in `use-map-data.ts`; returns the envelope instead of the array. | delete |
| map/lib/map-config.ts | 61 | Env-driven map config | partial | L50 `process.env.NEXT_PUBLIC_MAP_TILES_URL ?? '/tiles/india.pmtiles'`: `.env.example` ships the variable empty, `??` keeps `''`, and the source URL becomes `pmtiles://` (no file). Use `or`. `'use client'` on a constants module is unnecessary. Env vars: `NEXT_PUBLIC_MAP_TILES_URL`, `NEXT_PUBLIC_MAP_STYLE`, `NEXT_PUBLIC_MAP_INITIAL_VIEW`. L61 hard-coded openstreetmap.org attribution link (fine). | fix |
| map/lib/map-style.ts | 179 | MapLibre style JSON for 3 themes | partial | Source-layer names (`water`, `waterway`, `landcover`, `transportation`, `building`, `boundary`, `place`) are the OpenMapTiles schema, but `docs/map-tiles.md:47` tells the operator to download a Protomaps build (different layer names): with that file only water would draw. L85-86 glyph and sprite URLs point to `/tiles/fonts` and `/tiles/sprites`, which are not in the repo (label layer and sprite load fail). Filters use the legacy (non-expression) syntax. `india-boundary-override` is a hidden placeholder layer. | fix |
| map/lib/pmtiles-protocol.ts | 26 | Registers the `pmtiles://` protocol | working | `new Protocol()` + `addProtocol('pmtiles', protocol.tile)` matches pmtiles 4.5 and maplibre-gl 6.11 (`addProtocol` is exported). `as any` cast unnecessary. | keep |
| map/lib/color-ramp.ts | 103 | Quantile colour ramp + legend | working | Pure function. With few distinct scores several classes collapse to the same break (legend rows repeat the same range). | keep |
| core/index.ts | 17 | Barrel | dead | No importer (every user imports the component files directly). Does not export `NumberTicker`, `PageTransition`, `PrintLayout`. | delete or use consistently |
| core/components/number-ticker.tsx | 108 | Animated KPI number (used by `components/sentinel/core/stat-card.tsx`) | working | L1 `// @ts-nocheck` (not needed; the code type-checks in principle). First paint and SSR show `0` until the element is in view, so a KPI reads "0" for a moment (and stays "0" if the effect never runs). | keep (remove `@ts-nocheck`) |
| core/components/page-transition.tsx | 52 | Fade/slide wrapper around each page (used by the shell) | working | L1 `// @ts-nocheck`. The `exit` variant never plays (no `AnimatePresence` in the shell). `key={pathname}` in the shell remounts the whole page tree on every navigation. | keep |
| core/components/print-layout.tsx | 230 | Print frame with running header/footer and a Section 65B certificate | dead | Not imported anywhere. L1 `// @ts-nocheck`. L34 default `documentHash` is `e3b0c442...b855` = SHA-256 of the EMPTY string, printed as "SHA-256 VERIFICATION HASH". L147-151 every page footer states "SECTION 65B EVIDENCE CERTIFIED / TAMPER-SEALED LEDGER RECORD / IMMUTABLE AUDIT TRAIL VERIFIED" unconditionally, and L203-208 prints a ready-signed-looking certificate citing the Indian Evidence Act 1872 (replaced by the Bharatiya Sakshya Adhiniyam 2023, s.63) with default officer and station names. Must not reach a court document in this state. | rewrite (hash and certification only from server data) or delete |
| core/components/sandbox-ribbon.tsx | 71 | "SANDBOX" corner ribbon when `NEXT_PUBLIC_SANDBOX_MODE` is true | working | Unused imports (`useEffect`, `useState`). Duplicate of `components/sentinel/shell/sandbox-ribbon.tsx`. | keep one |
| core/components/sandbox-ribbon.test.tsx | 61 | Vitest for the ribbon | working | L13 assigning `undefined` to `process.env` stores the string "undefined" (harmless here). Not run by me. | keep |
| core/components/sr-table-alternative.tsx | 257 | Screen-reader tables for the map and the graph | partial | L1 `// @ts-nocheck`. Used by map-view only; `GraphSrTableAlternative` is unused (the graph has no accessible alternative). L220 prints `Math.round(riskScore)%` but the score is 0..1, so every zone reads "0%" or "1%". L227-234 reads `title`, `type`, `timestamp`; the map passes `caseTitle`, `offenseType`, `occurredAt`, so every incident reads "Reported Incident / General / N/A". L222 "Default Zone" literal. Renders every zone as a DOM row (no cap). `summary` attribute on `table` is obsolete. | fix |
| core/components/theme-toggle.tsx | 157 | Light / dark / high-contrast switch (command bar) | working | L1 `// @ts-nocheck`. Variant `dropdown` is declared and not implemented. Unused imports. Theme names match `app/layout.tsx`. | keep |
| core/components/web-vitals-reporter.tsx | 86 | Sends Web Vitals to `/api/telemetry` | working | L1 `// @ts-nocheck`. Target is the Next route `app/api/telemetry/route.ts` (filesystem routes win over the `/api/:path*` rewrite); that route discards the body and returns 204, so nothing is recorded. Mentions FID, which `web-vitals` no longer reports. | keep or delete (it measures nothing today) |
| providers/query-provider.tsx | 29 | TanStack Query provider | working | Docstring says 30 s stale time, code says 4 s (L16). No default `retry` policy: every failing query (the many missing endpoints) is retried 3 times with back-off before the UI reacts. Tutorial-style comments. | keep (set `retry` for 4xx to false) |
| providers/theme-provider.tsx | 11 | next-themes wrapper | working | None. | keep |
| onboarding/components/first-run-tour.tsx | 281 | Five-step welcome modal (localStorage flag) | partial | L1 `// @ts-nocheck`. Mounted in the global shell, so it also opens on `/login` before sign-in (800 ms after first load). Copy asserts features that do not work: "every query audited in immutable logs", "Press Cmd+P to preview court-ready printable dossiers" (print layout is dead), "Section 65B export", "time-scrubbers and geo-spatial overlays". Arrow keys are captured globally while open. All text hard-coded English. | fix (show only after sign-in; correct the copy) |
| onboarding/components/help-drawer.tsx | 331 | Floating "?" button + shortcuts / disclosure-ladder drawer | partial | L1 `// @ts-nocheck`. L31-60 lists shortcuts that are implemented nowhere in the client: Cmd+D, Cmd+E, Space preview, R, T, F, +/- (only j/k/x/Space in the cases table and `?` exist). L62-103 describes L0-L3 disclosure rules ("watermarked with badge number, timestamp and IP", "two-approver path") as product behaviour; the approvals UI does not perform them (see security rows). Floating button is rendered on every page including `/login`. L142 `handleClose` in the effect deps re-subscribes the key listener every render. | fix |
| cdr/components/cdr-workspace.tsx | 77 | CDR analysis page (`/cdr`) | broken | Pure mock-up: L23 "Warrant Status: APPROVED" is a literal; L24 "Request Dump" button has no handler; L42-43 two hard-coded phone numbers with counts; L58 text "[Deck.gl Map Rendered Here]"; L69 "Timeline visualization" box. No case selector and no API call, although the server has 12 endpoints under `/api/cases/:caseId/cdr/*`. i18n keys used (`CDR.title`, `towerDump`, `commonNumbers`, `coverageArea`, `heatmap`, `imeiImsiSwap`) all exist. Works as a server component (no `"use client"` needed). The page is not linked from the sidebar. | rewrite |
| money/components/money-workspace.tsx | 73 | Money-trail page (`/money`) | broken | Pure mock-up: L32-41 two hard-coded accounts with mule scores 95 and 72 and "fired rules"; L14 "Watch List Export" button has no handler; L53 and L64 placeholder boxes ("Path search visualization", "UPI Handle Graph"). No API call, although `POST /api/cases/:id/money/trail`, `/mule-score`, `/watch-list` and `GET /upi-graph` exist. i18n keys exist. Not linked from the sidebar. | rewrite |
| review/components/er-side-by-side.tsx | 92 | Entity-resolution side-by-side card | dead | Not imported (the review tab renders its own placeholder). L79 dumps `JSON.stringify(explanationPayload)` to the user. L83/L86 the reason is a fixed string ("Reviewer rejected" / "Reviewer confirmed") although the server stores a reviewer reason. i18n keys exist. | fix and use in `review-tab` |
| review/components/face-review.tsx | 59 | Face-match review card | dead | Not imported. No confirm/reject actions at all (server has `POST /api/faces/:id/confirm` and `/reject`). Image URLs are expected as props; no endpoint in the client produces them. "Restored" label not translated. | fix and use |
| review/components/graph-approval-card.tsx | 61 | Approval card for a proposed graph write | dead | Not imported (agent-chat-panel has its own card). L41 `JSON.stringify(n.properties)` shown raw. | delete (duplicate) |

## Audit G — ledger-service, Python services, compose, CI, root scripts, env, docs

Branch `fix/full-repair`. Read-only audit. Nothing was installed, built or run.
86 in-scope files were read in full (list from `git ls-files`). About 30 files in `server/` and `client/` were also read (callers, Dockerfiles, `env.ts`, Prisma ledger schema) only to check the wiring and contracts.

`.agents/skills/**` (inventory only, not audited): 103 vendored third-party skill files — 9 `pinecone-*` skills (31 files) and 10 `prisma-*` skills (72 files) — plus `.agents/skills-lock.json`.

Words used: **working** = does what it says; **partial** = runs but has real defects; **broken** = cannot do its job as written; **dead** = never called / stub.
"(unverified)" = based on my knowledge of the library or image, not on a run.

---

### 1. File table

#### 1.1 ledger-service

| File | Lines | Purpose | Status | Defects (concrete, with line numbers) | Action |
|---|---|---|---|---|---|
| `ledger-service/index.ts` | 94 | Express entry: auth middleware, migrations, routes | partial | (a) `/health` (l.82) is registered after the auth middleware (l.45-54), so it needs the key; no healthcheck can call it. (b) l.59 looks for migrations in `import.meta.dir/migrations`; in the Docker image the bundle is `/app/dist/index.js` and migrations are at `/app/migrations` (Dockerfile l.12), so l.60 returns silently and no table is created (unverified bundler behaviour). (c) l.31-39 generates a dev key only when `LEDGER_KEY_FILE` is unset; both compose files set it to a path that does not exist. (d) l.28/56 reads `DATABASE_URL`; `LEDGER_DATABASE_URL` from root `.env.example:166` is never read. (e) l.47-50 compares string length, then `timingSafeEqual` on byte buffers: a multi-byte key throws RangeError (500, not 401). (f) l.88 only logs `LEDGER_EXTERNAL`; nothing uses it. (g) l.68 treats any error containing "already exists" as success. (h) l.84 `PORT` comes from env; root `.env` has `PORT=4000`. | fix |
| `ledger-service/src/chain.ts` | 261 | Hash chain, Ed25519 signing, Merkle, checkpoint | partial | (a) `verify` (l.139-151) and `verifyChain` (l.178-197) recompute only each row's own hash. They never check the signature and never check `row.prev_hash === previous.entry_hash`. Deleting rows, re-ordering, or re-writing a row together with its hash passes. (b) No public key is ever derived or exposed (`getPublicKeyAsync` never called), so signatures cannot be verified by anyone. (c) l.112-119: `seq`, `createdAt`, `signerKeyId` are not in the hash, so they can be changed freely. (d) l.121 appends `prevHash` again although it is already inside `canonical` (harmless). (e) `seq` is BIGSERIAL; `pg` returns it as a string, but it is typed `number` (l.42, 65, 100, 105, 130). (f) l.255 `ON CONFLICT ... DO UPDATE SET root = EXCLUDED.root` keeps the OLD signature for a NEW root. (g) `buildCheckpoint` (l.244-262) accepts ranges beyond the head and empty ranges (signs the all-zero root), and never calls an external adapter. (h) Merkle (l.209-242): last leaf duplicated on odd levels, no leaf/node domain separation, proof has no direction bits. (i) l.89-94 `version` is not validated. `@noble/ed25519` 2.1.0 use is correct: `signAsync` (l.37) needs no sha512 setup. | fix |
| `ledger-service/src/db.ts` | 10 | Second pg Pool | dead | Never imported (index.ts l.56 makes its own pool). | delete |
| `ledger-service/src/routes/anchor.ts` | 107 | `/anchor`, proof, verify-chain, tx-history, checkpoint | partial | (a) `VALID_TYPES` l.6-10 rejects 4 types the server really sends (`AccessDecision`, `export`, `DOWNLOAD_RECEIPT`, `COURT_ERASURE`) with 400. (b) No lookup by resource; server `verify-hash` needs one. (c) l.44 bad UUID gives 500, not 400/404. (d) l.70-71 `limit`/`page` NaN goes to SQL (500). (e) l.90-91 `fromSeq`/`toSeq` not checked to be integers. (f) l.17 destructures `req.body`, which is undefined in Express 5 without a JSON body. (g) `POST /anchor/checkpoint` is called by nobody in the repo, so `ledger_checkpoint` stays empty and every proof returns `merkleProof: null`. | fix |
| `ledger-service/src/routes/warrant.ts` | 78 | Warrant grant / revoke / verify | partial | (a) l.40-44 revoke needs the ledger's own UUID; the server sends a Prisma cuid, so the cast fails (500) and the warrant stays ACTIVE. (b) grant/revoke are plain INSERT/UPDATE; neither is anchored in the chain here. (c) l.68 a GET request writes to the DB. (d) l.31 `expiresAt` not validated. (e) No guard against duplicate active grants. | fix |
| `ledger-service/src/external/adapter.ts` | 43 | Factory for external anchoring | dead | `createExternalAdapter` is called nowhere. Uses `require()` in an ESM file (l.29, 34, 39). | rewrite or delete |
| `ledger-service/src/external/rfc3161.ts` | 35 | RFC 3161 timestamp client | broken, dead | l.18-19 sends a PKCS#1 DigestInfo, not a `TimeStampReq` (no outer SEQUENCE, no version, no nonce/certReq); a real TSA rejects it. l.32 stores the raw reply without parsing it or checking PKIStatus. l.33 `timestampedAt` is the local clock, not the TSA time. | rewrite |
| `ledger-service/src/external/immudb.ts` | 29 | immudb adapter | dead (stub) | Constructor always throws (l.20). File is not valid UTF-8 (cp1252 dash, l.1, 19, 27). | delete |
| `ledger-service/src/external/nbf.ts` | 38 | NBF/Vishvasya adapter | dead (stub) | Constructor always throws (l.28). Not valid UTF-8 (l.1). The header's statements about MeitY are unverifiable. | delete |
| `ledger-service/migrations/001_init.sql` | 60 | Ledger schema | partial | (a) Table `warrant_access` (l.44-57) has the same name as the app's Prisma table (`server/prisma/schema/ledger.prisma`, `@@map("warrant_access")`) with different columns. On a shared DB, l.59 `CREATE INDEX ... (case_id, resource)` fails, the whole batch rolls back and the service exits. (b) Comment l.7 is false (hash does not cover "all non-entryHash fields"). (c) "Append-only" is not enforced: no trigger, no REVOKE. (d) No migration bookkeeping table. | fix |
| `ledger-service/Dockerfile` | 15 | Image | broken | (a) migrations path, see index.ts (b). (b) No HEALTHCHECK. (c) `USER 1001` cannot write `/app`, so the dev-key fallback cannot work. (d) `oven/bun:1.3.14` and its `-distroless` tag: existence unverified. (e) `bun build` bundling of `pg` (optional `pg-native`) unverified. | fix |
| `ledger-service/package.json` | 22 | Manifest | partial | No `scripts` at all (no test/start/typecheck). `@types/bun: latest` (l.7) unpinned. | fix |
| `ledger-service/bun.lock` | 230 | Lockfile | working | Matches package.json (`@noble/ed25519@2.1.0`, `pg@8.23.0`, `express@5.2.1`). | keep |
| `ledger-service/tsconfig.json` | 30 | TS config | working | `jsx` setting is unused. | keep |
| `ledger-service/.env.example` | 19 | Env template | partial | l.8 points to `/run/secrets/ledger-signing-key`, which exists nowhere; first anchor then fails at chain.ts l.9. l.1 uses a local Postgres that no compose file provides. | fix |
| `ledger-service/.gitignore` | 34 | Ignore | partial | `.dev-signing.key` (written by index.ts l.35) is not ignored: a private key can be committed. | fix |
| `ledger-service/.dockerignore` | 7 | Ignore | working | Should also exclude `.dev-signing.key`. | keep |
| `ledger-service/README.md` | 15 | Readme | partial | `bun init` boilerplate. Nothing about env, key, migrations, routes. | rewrite |
| `ledger-service/src/test/chain.test.ts` | 151 | Chain unit tests | partial | Fake Pool matched on SQL substrings (l.20-74): no real Postgres, no real BIGINT strings. No test checks a signature, a broken link, a deleted row or the advisory lock. `beforeAll` unused (l.2). l.13 sets `LEDGER_KEY_ID` after the import has already read it (import hoisting). Temp key file never removed. | keep, extend |
| `ledger-service/src/test/merkle.test.ts` | 54 | Merkle tests | partial | l.40-47 "odd-length proof verifies" only compares the root with itself; the proof is not walked. | fix |

#### 1.2 ner-service

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `ner-service/main.py` | 83 | FastAPI app | broken (against the server) | (a) l.16-17, 44-45: body is `{text: str}` and the reply is one object. The server sends `{texts: [...]}` and expects an array (`server/src/nlp/ner-client.service.ts:45,55`): every call is 422. (b) No `/ner` route, but `server/src/nl-query/cypher-generator.service.ts:52` calls it. (c) l.12 default key `"test-key"` when the env var is missing (fail-open). (d) l.81-83 `/readyz` says ok even when both models failed to load. (e) l.77 lower-cases ITRANS, which is case-sensitive (loses long vowels). (f) l.39 missing header gives 422, not 401. (g) `langdetect` not seeded (non-deterministic). | fix |
| `ner-service/models.py` | 92 | GLiNER + IndicNER | partial | (a) l.6-18 models load at import; any failure is printed and swallowed, service then runs rules-only without telling anyone. (b) `ai4bharat/IndicNER` is a gated Hugging Face model (unverified): needs `HF_TOKEN` and an accepted licence. (c) No chunking: GLiNER truncates long text, IndicNER errors over 512 tokens (caught at l.73). (d) l.4 `torch` imported, unused. (e) Labels are lower-case (`person`), the server filter in cypher-generator l.86 wants `PERSON`/`PER`. API use (`GLiNER.from_pretrained`, `predict_entities`, `pipeline("ner", aggregation_strategy="simple")`) is correct. | fix |
| `ner-service/rules.py` | 139 | Regex entities + kinship | partial | (a) l.105 `dateparser.parse` without `DATE_ORDER: DMY`: `12-05-2023` becomes 5 December. (b) l.65 `bank_account` = any 9-18 digit number, confidence 1.0. (c) l.69 `url` matches `Rs.500`, `Sec.302`, `3.5`. (d) l.73 `law_section` swallows the rest of the sentence. (e) l.78 kinship group 1 can take up to 2 words before the name ("accused Ravi Kumar"); group 3 is always one word. (f) l.127-128 `R/o` target (a place) is labelled `person`. (g) l.114 the raw Aadhaar stays in `text`; l.43 the 8-hex unsalted hash plus last 4 digits is brute-forceable. (h) l.101 date check can never match (dead). Verhoeff and Luhn tables are correct (checked by hand). | fix |
| `ner-service/download_models.py` | 11 | Pre-download weights | dead | No Dockerfile step or script runs it. | wire into Dockerfile |
| `ner-service/requirements.txt` | 11 | Deps | partial | Everything unpinned except two lower bounds. `torch` default wheel pulls CUDA (multi-GB). `pytest`, `httpx` in runtime deps. No spaCy (docs claim it). | fix |
| `ner-service/Dockerfile` | 16 | Image | broken | l.15 HEALTHCHECK calls `/health`; the app serves `/readyz` only, so the container is always unhealthy. l.12 "placeholder": weights are not baked, so about 2 GB is downloaded on every start into `/tmp/huggingface`, which is RAM (tmpfs) in `docker-compose.yml:86-87`. start-period 5 s. | fix |
| `ner-service/test_main.py` | 53 | Tests | partial | Importing `main` loads the real models (network, minutes). No auth-failure test, no positive Aadhaar test (l.16-20 admits it), result of l.37 depends on GLiNER scores. | fix |
| `ner-service/.dockerignore` | 7 | Ignore | working | | keep |

#### 1.3 face-recognition-service

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `face-recognition-service/main.py` | 145 | FastAPI app | partial | (a) l.16-22 the licence gate blocks start for every engine, also the Apache-licensed default `opencv_sface`. (b) l.31 engine loads at import (network download). (c) l.42 `gfpgan` is not in requirements, so `FACE_RESTORE=advisory` always degrades. (d) l.69 `file.content_type` can be None (500). (e) l.118-121 a GAN-restored face can replace the real embedding. (f) l.139 returns `dim` 128 by default while the server's Pinecone face index is 512. | fix |
| `face-recognition-service/engines/__init__.py` | 22 | Engine factory | working | | keep |
| `face-recognition-service/engines/base.py` | 85 | Interface + quality score | working | Docstring l.34 says `quality: float`; engines return `quality_score` and a dict. | keep |
| `face-recognition-service/engines/sface_engine.py` | 131 | YuNet + SFace | partial | (a) l.17, 40-54 models are downloaded from GitHub at start into `/app/models`; with `read_only: true` this throws and the service cannot start. (b) l.98-99 comment says "Normalize" but the vector is not normalised. (c) l.70 `setInputSize` on a shared detector inside a sync endpoint (thread pool): race between requests. (d) l.70 detection at full size up to 8000x8000. (e) l.102 pose is always zero, so the pose part of the quality score is fake. OpenCV API calls are correct. | fix |
| `face-recognition-service/engines/insightface_engine.py` | 73 | buffalo_l engine | partial (unverified) | Weights go to `~/.insightface`; uid 1001 has no writable home in the image (unverified). l.13 says "commercial license... if you have one", main.py l.20 says "non-commercial research only": the two messages disagree. l.26 `version` is the library version, not the model's. | fix |
| `face-recognition-service/engines/vendor_engine.py` | 25 | Vendor slot | dead (stub) | l.25 raises NotImplementedError. | keep as stub or delete |
| `face-recognition-service/requirements.txt` | 8 | Deps | partial | `onnxruntime` unpinned. No `httpx`/`pytest` (tests need them). No `gfpgan`. `insightface==0.7.3` with `pydantic==2.6.3` may clash with a recent `albumentations` (unverified). | fix |
| `face-recognition-service/Dockerfile` | 18 | Image | partial | l.15 "placeholder": weights not baked. l.14 makes `/app/models` writable, which `read_only: true` cancels. | fix |
| `face-recognition-service/scripts/calibrate-faces.py` | 63 | "Calibration" | broken (fake) | l.6-28 returns hard-coded thresholds; l.44-47 writes a made-up `calibratedAt` and `setSize: 1000`; `--dataset` is never read; prints "Calibration successful". Its output is the tracked `server/face-calibration.json`. | rewrite or delete (and the JSON) |
| `face-recognition-service/test_face.py` | 19 | Tests | broken | `FACE_MODEL_LICENSE_ACK` is not set, so `from main import app` (l.6) raises at main.py l.17. Also needs `httpx` and a model download. Only health + two auth tests; no detection test. | rewrite |
| `face-recognition-service/.dockerignore` | 7 | Ignore | working | | keep |

#### 1.4 document-analysis-service

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `document-analysis-service/main.py` | 165 | OCR / enhance / convert / SVG | partial | (a) l.28 default key `"fallback"` (fail-open). (b) l.55, 89 a new `RapidOCR()` per request. (c) Default RapidOCR models are Chinese + English: Hindi/Devanagari scans are not read (unverified). (d) Reply has no `confidence`; `server/src/parsers/image/chunk-image.ts:46` reads it, so NEEDS_REVIEW never triggers. (e) l.52 `qpdf` is not in the image. (f) l.138-141 `libreoffice` is not in the image: `/convert` always 500. (g) l.113-117 deskew: `minAreaRect` on int64 points very likely throws (unverified), the angle logic is for OpenCV older than 4.5.1, and `gray > 0` selects almost every pixel. (h) No size or page limits. (i) l.82 leaks exception text. (j) `/convert`, `/enhance-image`, `/rasterize-svg` have no caller in `server/src`. | fix |
| `document-analysis-service/render.py` | 188 | Watermarked page tile | partial | (a) l.30-31 S3 credentials default to `dummy`; dev compose does not pass them. (b) l.167-171 type guessed from the key's extension only. (c) l.104, 130 `DejaVuSans.ttf` is not installed, falls back to the tiny default font. (d) l.114-125 rows are 61 px apart but rotated text is about 200 px high: heavy overlap. (e) l.149 `async def` does blocking boto3 + Pillow. (f) l.128 stamp always says "RESTRICTED COPY". (g) l.159 `int()` on bad input gives 500. (h) l.117 `rads` unused. | fix |
| `document-analysis-service/watermark_ops.py` | 143 | Invisible watermark | broken (silent no-op) | (a) `invisible-watermark` is not in requirements.txt, so l.78-81 returns the ORIGINAL image with HTTP 200; the server does not read the `X-Watermark-Applied` header. (b) l.136-138 "confidence" = share of non-zero bytes: any random image scores near 1.0. (c) l.13-17 robustness numbers "measured on test set": no test set or measurement exists. (d) l.7 says Apache-2.0; the library is MIT (unverified). (e) l.54 comment says 32 bits, l.55 uses 64. | rewrite |
| `document-analysis-service/requirements.txt` | 12 | Deps | partial | No `invisible-watermark`. Pillow only transitive. 6 packages unpinned. `rapidocr-onnxruntime` depends on `opencv-python`, which clashes with the pinned headless build (unverified). No `httpx`/`pytest`. | fix |
| `document-analysis-service/Dockerfile` | 17 | Image | broken | No `qpdf`, no `libreoffice`, no `fonts-dejavu-core`. | fix |
| `document-analysis-service/test_doc.py` | 108 | Tests | broken | SyntaxError: `client.post(` opened at l.49 is never closed before `assert` on l.53; the file cannot be collected. l.2 imports `main` before l.8 sets the key, so all authed calls would be 401. l.48 SVG has no size, CairoSVG raises "size is undefined" (unverified). | rewrite |
| `document-analysis-service/.dockerignore` | 7 | Ignore | working | | keep |

#### 1.5 Root: compose, CI, scripts, env, readmes, rules

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `docker-compose.yml` | 157 | "Production" stack | broken | (a) `server` build fails: `server/Dockerfile:7` builds `./src/index.ts`, which does not exist (entry is `src/app.ts`). (b) `client` build fails: `client/Dockerfile:10` copies `.next/standalone`, `client/next.config.ts` has no `output: "standalone"`; `BACKEND_URL` is undefined at build, so the rewrite target is `undefined/api/:path*`. (c) Both Dockerfiles' HEALTHCHECK passes `--healthcheck`, a flag nothing implements; `CMD ["bun","run",...]` on an image whose ENTRYPOINT is already bun (unverified). (d) l.14-15, 37-38, 63-64, 82-83, 96-97, 110-111: every container gets the whole `.env`, so all server secrets go to client, NER, face, doc. (e) With `.env.example` values all service URLs, `NEO4J_URI`, `S3_ENDPOINT` are `localhost`; this file overrides none. (f) `PORT=4000` from `.env` reaches ledger (listens on 4000, not 3002) and client (4000, mapped 3000:3000). (g) l.68 key file does not exist; l.66-67 `rfc3161` with empty `TSA_URL` (adapter is dead anyway). (h) Ledger uses the app `DATABASE_URL` (table clash). (i) l.99 `read_only` vs face model download. (j) l.125-126 GDS allowlist lacks `gds.graph.project` and `gds.util.asNode`, both used in `server/src/graph/analytics/centrality.service.ts:35,44` and `community.service.ts:18,31`; APOC is not installed (l.124) but `server/src/graph/writer/ownership.writer.ts:18` calls `apoc.merge.node`; `unrestricted` is set empty. (k) No Postgres, no Inngest, no bucket creation. (l) l.137 `bitnamilegacy/minio:latest`: frozen legacy image, unpinned; l.139 `command: server ...` probably does not fit the Bitnami entrypoint (unverified). (m) l.143-144 default `minioadmin` credentials. (n) l.45-49 server waits only for neo4j and minio. (o) No healthcheck for ledger/ner/face/doc at compose level. (p) l.17 `INNGEST_BASE_URL` on the client; `host.docker.internal` needs `extra_hosts` on Linux. No `version:` key (fine). Distroless healthchecks are exec-form (fine). | rewrite |
| `docker-compose.dev.yml` | 246 | Dev stack | broken | (a) l.71 and l.92: ledger and server share `DATABASE_URL`; `warrant_access` clash; l.88 `prisma db push` also drops the ledger's tables. (b) l.73 key file never created: every anchor 500. (c) l.55-58 doc service gets `S3_ENDPOINT` but no access key / secret / bucket: `/render` always 500. (d) l.213 `"8001:8001"`: the face container listens on 8000, so `http://localhost:8001` (`.env.example:45`) is dead. (e) l.40-43 `FACE_MATCH_ENGINE` is not passed to the face service, the server gets it from `.env`: they can disagree. (f) l.26, 42, 57, 74, 107 `FACE_MODEL_LICENSE_ACK=true` hard-coded on every service: the gate is acknowledged for everyone. (g) l.166-167 `$$` variables are expanded inside a container that has no such env, so custom MinIO credentials or bucket are ignored. (h) l.8-9 same Neo4j allowlist problem. (i) No Postgres and no Inngest service; l.99 `host.docker.internal`. (j) Ledger has no healthcheck and the server does not depend on it. (k) l.144, 160 `:latest` on legacy images; l.80, 127 `oven/bun:1`; l.171 etc. `alpine` unpinned. (l) l.86 bind-mounts the host `server/` (host `node_modules` mixed with Linux ones). Healthcheck paths l.30, 46, 61, 121 are correct. | rewrite |
| `.github/workflows/main.yml` | 87 | CI | broken | (a) l.19 `typecheck` without `db:generate`: `src/generated/prisma` is git-ignored (`server/.gitignore:36`). (b) l.20 `bun test --isolate` drops the `--preload ./test/setup.ts` that `server/package.json:84` uses. (c) l.31 client build needs `BACKEND_URL`. (d) l.42-47 Python loop: `pytest` failure is turned into an echo, so the job is always green; three requirement sets with conflicting pins go into one environment; the face gate variable is not set. (e) l.54 `trivy-action@master` mutable ref, `exit-code: 1`. (f) l.63 gitleaks without `GITHUB_TOKEN` env and without `fetch-depth: 0`. (g) l.77-87 integration: `.env.example` has empty required values, both images fail to build, `sleep 15`, and `/api/health` (l.87) is not a route. (h) No job for ledger-service. (i) l.14 `setup-bun@v1`. | rewrite |
| `scripts/generate-api-types.sh` | 12 | OpenAPI to TS types | partial (unverified) | Paths are right (`server/openapi.json`). File mode 100644 (not executable). May need a full server env to import the registry (unverified). | keep |
| `scripts/vector-migrate.ts` | 89 | Vector store migration | broken | l.4 imports `server/src/providers/pgvector.store.js`: no such file. `VECTOR_STORE` only allows `pinecone` (`server/src/env.ts:109`). l.6 unused import. l.72 puts narrative text into vector metadata (against rule d.3). | delete |
| `.env.example` | 169 | Root env template | partial | (a) Blank optional keys fail Zod as empty strings: l.18 `BOOTSTRAP_ADMIN_EMAIL` (env.ts:46), l.24 `OIDC_ISSUER` (:54), l.153 `WATERMARK_HMAC_SECRET` (:227), l.156 `COI_PEPPER` (:231), l.158 `JML_WEBHOOK_SECRET` (:233): the server exits even after the required ones are filled. (b) l.41 `FACE_MODEL_LICENSE_ACK=false` stops the face service. (c) l.40+43 `opencv_sface` with version `0.7.3`: the engine reports `2021dec`, so `server/face-calibration.json` never matches (always UNCALIBRATED). (d) l.166 `LEDGER_DATABASE_URL` is read by nothing. (e) Missing: `LEDGER_KEY_FILE`, `LEDGER_KEY_ID`, `LEDGER_EXTERNAL`, `ALLOWED_ORIGIN`, `MIN_FACE_DET_SCORE`, `BACKEND_URL`. (f) l.162 `PORT=4000` leaks into other containers. (g) l.45, 47, 49, 67, 81, 98 localhost values. (h) l.161 stray comment. | fix |
| `.gitignore` | 9 | Ignore | partial | No rule for `.dev-signing.key`, `*.key`, `face-recognition-service/models/`, `.venv`, `.pytest_cache`. `server/.env.test` is tracked in spite of l.2 (values are dummies). | fix |
| `README.md` | 39 | Readme | broken | See section 4. Following it does not give a running system. | rewrite |
| `README-DEPLOY.md` | 4 | Deploy guide | broken | Both commands use a file and a profile that do not exist. | rewrite |
| `GEMINI.md` | 3 | Pointer to AGENTS.md | working | AGENTS.md itself has false rows (section 4). | keep |
| `.agents/rules/00-crimenet.md` | 38 | Agent rules | partial | l.18 broken sentence ("every MATCH needs ``."). l.30 and l.26 are not true of the repo (section 4). | fix |

#### 1.6 docs

Status here means: how far the text matches the code. Details are in section 4. "spot-checked" = only the claims listed in section 4 were verified.

| File | Lines | Purpose | Status | Defects | Action |
|---|---|---|---|---|---|
| `docs/CDR-ANALYSIS.md` | 36 | CDR tools | partial (spot-checked) | BRIN index (l.36) not found. | fix |
| `docs/CHANGELOG.md` | 4 | Changelog | broken | `compose.prod.yml` with TLS does not exist. | rewrite |
| `docs/DEPLOYMENT-TOPOLOGIES.md` | 49 | Topologies | broken | Topologies B and C cannot be configured (`pgvector`); "Postgres 15 (Docker)" does not exist. | rewrite |
| `docs/STATUS.md` | 22 | Module status | broken | Tesseract, spaCy, `/api/face-recognition`, "no `as any`", mojibake in every row. | rewrite |
| `docs/architecture.md` | 17 | Diagram | partial | Leaves out document-analysis-service, MinIO, ledger DB. | fix |
| `docs/auth-onboarding.md` | 26 | Auth flow | partial (spot-checked) | Token sign-up page and `/api/evidence/upload` do not exist. | fix |
| `docs/build-spec-v5.md` | 1049 | Original spec | dead (historic) | Describes a different system: Fabric, Tesseract.js, Vault, Traefik, Google Maps, `backend/` + `web/`, other endpoint names. | keep, mark as historic |
| `docs/compliance/admin-guide.md` | 2 | Admin guide | partial | `/admin` page not found (only `/admin/users`, `/admin/audit-log`). | fix |
| `docs/compliance/cert-in-dpdp-mapping.md` | 11 | Compliance map | broken | Wrong runbook path, no Chrony, no `compose.prod.yml`. | rewrite |
| `docs/compliance/inspector-quick-start.md` | 2 | Quick start | working | Two lines of greeting. | keep |
| `docs/compliance/stride-dfd.md` | 16 | STRIDE | broken | Traefik and `compose.prod.yml` do not exist. | rewrite |
| `docs/compliance/threat-model.md` | 10 | Threat model | partial (spot-checked) | Thin; claims not checkable in my scope. | fix |
| `docs/compliance/vapt-checklist.md` | 4 | Checklist | broken | "TLS enforced" and "Audit logs anchored" are false. | rewrite |
| `docs/dashboard.md` | 18 | Dashboards | partial (spot-checked) | Files exist; role called AUDITOR is `AUDIT_LOGGER`. | keep |
| `docs/demo-script.md` | 154 | Demo script | broken | Start command cannot build; wrong env name; "Dev Auth / Passwordless" does not exist. | rewrite |
| `docs/dlp.md` | 227 | DLP | partial | Invisible watermark section is false; `/api/tripwires` not mounted at that path. | fix |
| `docs/ethics-privacy-governance.md` | 12 | Ethics | partial | "K-anonymity algorithm" is a hash-suffix rename. | fix |
| `docs/evidence-vault.md` | 33 | Vault UI | partial (spot-checked) | `POST /api/access/requests` is `/api/access-requests`. | fix |
| `docs/graph-schema.md` | 43 | Graph schema | unverified | Not checked against Neo4j code (outside my scope). | keep |
| `docs/hash-chain-consortium-design.md` | 28 | Ledger design | broken | No Fabric; wrong table names; not append-only; no blocks. | rewrite |
| `docs/identity-resolution-model.md` | 20 | ER model | partial | Missing file, wrong face thresholds. | fix |
| `docs/insider-threat-program.md` | 32 | Insider program | partial (spot-checked) | 5-minute job exists; rest unverified. | keep |
| `docs/map-tiles.md` | 224 | Map tiles | partial | Two API routes do not exist; wrong CLI and download commands (unverified); doubtful legal citations. | fix |
| `docs/need-to-know.md` | 49 | NTK engine | partial (spot-checked) | Routes and files exist; rules unverified. | keep |
| `docs/rag-pipeline.md` | 86 | RAG pipeline | broken | Four of five cited files do not exist; no mem0; default mode stated wrong. | rewrite |
| `docs/rbac-policy.md` | 21 | RBAC | broken | Says 3 roles, there are 6; wrong middleware name. | rewrite |
| `docs/security-audit-center.md` | 17 | Audit UI | partial | "Built without faking logic" is false (hard-coded numbers in the ledger explorer). | fix |
| `docs/synthetic-test-data.md` | 47 | Test data | broken | The import script does not exist. | rewrite |
| `docs/vector-search-pinecone.md` | 24 | Vector design | broken | Wrong index names, models, metric, and wrong about the spec. | rewrite |

Counts (86 files): working 12, partial 43, broken 26, dead 5 (`db.ts`, `adapter.ts`, `immudb.ts`, `nbf.ts`, `download_models.py`; `build-spec-v5.md` counted as dead/historic makes 6; `vendor_engine.py` counted as dead makes 7 and partial 41). Exact split used in the summary: working 12, partial 41, broken 26, dead 7.

---

### 2. Service wiring table

| Caller (file:line) | Env var / URL | Target service | Target port/path really served | OK? |
|---|---|---|---|---|
| `server/src/nlp/ner-client.service.ts:42` | `NER_SERVICE_URL` + `/extract` (`.env.example:49` localhost:8000; dev compose l.101 `http://ner-service:8000`) | ner-service | 8000, `POST /extract` (`main.py:44`) | Address yes. Payload no (section 3). |
| `server/src/nl-query/cypher-generator.service.ts:52` | `NER_SERVICE_URL` + `/ner` | ner-service | Route does not exist (only `/extract`, `/transliterate`, `/readyz`) | No: 404, swallowed at l.61. |
| `server/src/nlp/transliterate.service.ts:16` | `NER_SERVICE_URL` + `/transliterate` | ner-service | 8000, `POST /transliterate` (`main.py:68`) | Address yes. No JSON Content-Type header (l.18), so 422 (unverified); falls back silently. |
| `server/src/services/face-processing.service.ts:37`, `server/src/controllers/face-recognition.controller.ts:136` | `FACE_RECOGNITION_SERVICE_URL` + `/detect-and-embed` (`.env.example:45` and `env.ts:87` localhost:8001; dev compose l.102 `:8000`) | face-recognition-service | Container listens on 8000 (`Dockerfile:19`). Host mapping `8001:8001` (`docker-compose.dev.yml:213`) | In dev compose: address yes. From the host: no (wrong mapping). Payload: no (section 3). |
| `server/src/parsers/pdf/extract-pages.ts:16`, `server/src/parsers/image/chunk-image.ts:30` | `DOCUMENT_ANALYSIS_SERVICE_URL` + `/analyze` (`.env.example:47` localhost:8002; dev l.103 `:8000`) | document-analysis-service | 8000, `POST /analyze`; host mapping `8002:8000` (dev l.225) | Yes. |
| `server/src/dlp/watermark.service.ts:86` | same + `/render` | document-analysis-service | `POST /render` (`render.py:148`) | Address yes. Fails at run time in dev compose: no S3 credentials (dev l.55-58). |
| `server/src/dlp/watermark.service.ts:120,146`, `server/scripts/watermark-trace.ts:47` | same + `/watermark/embed`, `/watermark/trace` | document-analysis-service | Both exist | Address yes. Function is a no-op (library missing). |
| `server/src/ledger/ledger-client.service.ts:98,143,171,184,192`, `server/src/routes/ledger.routes.ts:24,38,59,76` | `LEDGER_SERVICE_URL` (`.env.example:98` localhost:3002; dev l.100 `http://ledger-service:3002`) | ledger-service | Default port 3002 (`index.ts:84`); with root `.env` (`PORT=4000`) in `docker-compose.yml` it listens on 4000 | Dev: yes. Prod compose: no. |
| `ledger-service/index.ts:56` | `DATABASE_URL` | Postgres | No Postgres service in either compose file; same URL as the app server | No: shared DB, table clash. |
| `ledger-service/src/chain.ts:7-9` | `LEDGER_KEY_FILE=/tmp/ledger-signing.key` (`docker-compose.yml:68`, dev l.73) | key file | File is never created or mounted | No. |
| `ledger-service/src/external/rfc3161.ts:10` | `TSA_URL` (`docker-compose.yml:67`, empty) | external TSA | Adapter is never constructed | No (dead). |
| `document-analysis-service/render.py:29-33` | `S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_BUCKET` | MinIO | 9000; dev passes only the endpoint; prod `.env` gives `localhost:9000` | No in both. |
| server (`env.ts:114`) | `S3_ENDPOINT` (`.env.example:67` localhost:9000; dev l.108 `http://minio:9000`) | MinIO | 9000; bucket created only in dev (and only with default credentials) | Dev: yes. Prod: no. |
| server (`env.ts:144`) | `NEO4J_URI` (`.env.example:81` localhost; dev l.93 `bolt://neo4j:7687`) | Neo4j | 7687 | Dev: yes. Prod: no. GDS/APOC calls blocked in both. |
| server (`env.ts:166`) | `INNGEST_BASE_URL=http://host.docker.internal:8288` (dev l.99) | Inngest dev server | No such service in the repo | No. |
| server (`env.ts:34`) | `DATABASE_URL` | Postgres (Neon) | External only | Needs a real Neon URL. |
| `client/next.config.ts:6,13` | `BACKEND_URL` (dev l.136 `http://server:4000`) | server | 4000 `/api/*` | Dev: yes. Prod build: undefined. |
| `ner-service/Dockerfile:15` (healthcheck) | `http://localhost:8000/health` | ner-service | `/readyz` only | No. |
| `docker-compose.dev.yml:30` | `/readyz` on 8000 | ner-service | exists | Yes. |
| `face-recognition-service/Dockerfile:18`, dev l.46 | `/healthz` on 8000 | face service | `main.py:143` | Yes. |
| `document-analysis-service/Dockerfile:17`, dev l.61 | `/healthz` on 8000 | doc service | `main.py:35` | Yes. |
| `server/Dockerfile:17`, `client/Dockerfile:16` | `bun run ... --healthcheck` | server / client | Flag implemented nowhere | No. |
| `docker-compose.dev.yml:121` | `http://localhost:4000/healthz` | server | `server/src/routes/index.ts:56` | Yes. |
| (none) | ledger `/health` | ledger-service | `index.ts:82`, needs the service key | No healthcheck exists. |
| `.github/workflows/main.yml:86-87` | `:4000/healthz`, `:3000/api/health` | server, client | `/api/health` is not a route | No. |
| `server/src/utils/startup-check.ts:47-50` | the four service URLs | — | Only prints them; no connection test | Cosmetic. |

---

### 3. Server <-> Python / ledger contract table

| Endpoint | Request the server sends | What the service expects / returns | Match? |
|---|---|---|---|
| NER `POST /extract` | JSON `{ "texts": string[] }`; expects `NERResponse[]` (`ner-client.service.ts:45,55`; used per index in `inngest/steps/extract-entities.step.ts:16-22`) | JSON `{ "text": str }`; returns ONE `{entities, relations}` (`main.py:16-17,35-37,62`) | No. Every call 422; after 3 tries the step throws. |
| NER `POST /ner` | JSON `{ text }`, wants `{entities:[{text,label}]}` with label `PERSON`/`PER` (`cypher-generator.service.ts:52-63,86`) | Route missing; labels are lower-case | No. |
| NER `POST /transliterate` | Body `JSON.stringify({text})`, header only the service key (`transliterate.service.ts:16-20`) | `{text: str}` as JSON; returns `{text}` | Shape yes; Content-Type missing (422, unverified). |
| NER auth | `X-Internal-Service-Key` (`utils/service-headers.ts:5`) | `Header(...)` + `hmac.compare_digest` (`main.py:39-42`) | Yes. Missing header gives 422. Default key `test-key`. |
| Face `POST /detect-and-embed` | npm `form-data` object as `fetch` body, headers = service key only, `formData.getHeaders()` never added (`face-processing.service.ts:34-41`; `face-recognition.controller.ts:130-140`) | `multipart/form-data` with field `file` and an `image/*` type (`main.py:68-70`) | No: no multipart boundary header reaches the service. |
| Face response | Reads `engine, modelVersion, dim, faces[].{bbox, det_score, embedding, keypoints, pose, quality_score, quality, restored}` | Returns exactly these (`main.py:125-141`) | Yes. |
| Face embedding size | Pinecone face index is created with 512 (`server/scripts/provision-vector-indexes.ts:45-50`) | Default engine `opencv_sface` returns 128 (`sface_engine.py:65-66`); insightface 512 | No with defaults: upsert rejected by Pinecone. |
| Face engine version | Namespace and calibration key use `FACE_MATCH_ENGINE_VERSION` default `0.7.3` (`env.ts:84`) | SFace reports `2021dec` (`sface_engine.py:62`) | No: tier is always UNCALIBRATED. |
| Face licence gate | Server has its own `FACE_MODEL_LICENSE_ACK` (default false, `env.ts:82`) and does nothing with it | Service refuses to start unless `true`, for every engine (`main.py:16-22`) | Gate is not tied to the engine. |
| Doc `POST /analyze` (PDF) | Web `FormData`: `file` (application/pdf, `doc.pdf`), optional `password` (`extract-pages.ts:10-20`) | `file`, `password` form field; returns `{pages:[{pageNumber,text,tables,pageClass,quality}], totalPages}` | Yes. Password PDFs fail (no `qpdf`). |
| Doc `POST /analyze` (image) | Web `FormData` `file`; reads `pages[0].text` and `pages[0].confidence` (`chunk-image.ts:27-47`) | No `confidence` field (`main.py:92-98`) | Partly: low-confidence review never fires. |
| Doc `POST /render` | JSON `{storageKey, page, watermarkText, classification}` (`watermark.service.ts:86-95`) | Same keys (`render.py:158-161`); PNG | Yes in shape. |
| Doc `POST /watermark/embed` | Web `FormData` `file` + `payload` = 32 hex chars (`watermark.service.ts:116-118`) | Uses the first 16 hex chars; returns the original with 200 when the library is missing | Shape yes; server never checks `X-Watermark-Applied`, so it treats an unmarked file as marked. |
| Doc `POST /watermark/trace` | Web `FormData` `file`; reads `{payload, confidence}` | Returns 16 hex chars; confidence is meaningless | Shape yes; result unusable. |
| Doc auth | `x-internal-service-key` | Same check, default key `fallback` (`main.py:28`, `render.py:28`, `watermark_ops.py:32`) | Yes; fail-open default. |
| Ledger `POST /anchor` | `{type, resourceType, resourceId, version?, payloadHash, idempotencyKey?}` | Same; `idempotencyKey` ignored; `type` must be in `VALID_TYPES` | Fields yes. Types no for: `AccessDecision` (`access/access-request.service.ts:216`), `export` (`case-export/case-export.service.ts:114`), `DOWNLOAD_RECEIPT` (`dlp/download-budget.service.ts:168`), `COURT_ERASURE` (`ops/erasure.service.ts:136`). These get 400; `anchorOnLedger` turns that into `null` (`ledger-client.service.ts:109-118`), so nothing is anchored and nobody is told. |
| Ledger `POST /anchor` response | Expects `{status, seq: number, id, entryHash}` | Returns these; `seq` is a string (BIGINT) | Works because the callers wrap it in `BigInt()`; the type is wrong. |
| Ledger 409 tamper | Throws `TAMPER_DETECTED` | 409 when the same resource + version comes with another hash (`anchor.ts:27-31`) | Yes. Note: a second approval of the same warrant request sends a new hash for version 1 (timestamp in the payload, `warrant.controller.ts:141`) and would get 409 (not traced fully). |
| Ledger `GET /anchor/proof/:id` | `:id` = ledger entry UUID (`ledger.routes.ts:38`) | Same | Yes. |
| Server `POST /api/ledger/verify-hash` | Calls `/anchor/proof/${resourceId}` with the RESOURCE id (`ledger.routes.ts:76`) | Looks up the entry UUID | No: always "No ledger entry found". |
| Ledger `GET /anchor/verify-chain` | `fromSeq`, `toSeq` | Same | Yes (but the check itself is weak, see chain.ts). |
| Ledger `GET /anchor/tx-history` | `page`, `limit` | Returns `{transactions:[snake_case rows], total, page, limit}` | Yes; the client maps both spellings. Client also expects Merkle steps as `{hash, direction, level}` (`client/features/security/components/ledger/types.ts`), the ledger returns `string[]`. |
| Ledger `POST /warrant/grant` | `{caseId, resource, grantedToId, grantedById, legalBasis, orderReference, expiresAt, ledgerEntrySeq}` (`warrant.controller.ts:179-188`) | Same; resource list equals the Prisma enum | Yes. The returned ledger id is thrown away. |
| Ledger `POST /warrant/revoke/:id` | Sends the Prisma `WarrantAccess.id` (cuid) (`warrant.controller.ts:284`) | Needs the ledger's UUID | No: 500, swallowed by `.catch(() => {})`. The warrant stays ACTIVE on the ledger and `/warrant/verify` keeps answering `hasAccess: true`. |
| Ledger `GET /warrant/verify` | `caseId, resource, userId` | Same; `{hasAccess, warrantId, ledgerEntrySeq, expiresAt, reason}` | Yes. |
| Ledger `POST /anchor/checkpoint` | Never called | exists | Dead: no checkpoints, no Merkle proofs. |
| Ledger auth | `X-Internal-Service-Key` | Required on every route, also `/health` | Yes. |

---

### 4. False statements in docs

#### README.md
- l.8 "Copy `server/.env.example` to `server/.env`": compose reads the ROOT `.env` (`docker-compose.yml:14-15` etc.); with only `server/.env`, compose stops ("env file not found"). All back-ticks in the file are escaped and show as text.
- l.15 `OPENAI_API_KEY`: the variable is `LLM_API_KEY` (`server/src/env.ts:99`).
- l.22 `MEM0_API_KEY` "(Conversational memory)": no such variable and no mem0 code in `server/`.
- l.28 `NEXT_PUBLIC_API_BASE_URL`: used nowhere in `client/`.
- l.29 `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`: the map is MapLibre; `client/features/map/components/map-view.tsx:13` says there is no such dependency.
- l.33 mentions two Python services; there are three, plus the ledger service. No word on `INTERNAL_SERVICE_KEY`, `DOCUMENT_ANALYSIS_SERVICE_URL`, `LEDGER_SERVICE_URL`, Inngest, Postgres.
- l.36-38 "start the application cluster using `docker-compose up`": the server and client images cannot be built (section 1.5).

#### README-DEPLOY.md
- l.3 `compose.prod.yml`: file does not exist. `--profile onprem`: no such profile (the only profile is `dev-ports` in the dev file).
- l.4 `exec server bun run bootstrap:admin`: the server image holds only `dist/`, `package.json`, `src/generated`, `prisma` (`server/Dockerfile:11-14`); `scripts/bootstrap-admin.ts` is not in it.

#### GEMINI.md -> AGENTS.md (the file it names as source of truth)
- AGENTS.md l.31 "NER service: spaCy 3.7.4 + transformers 4.38.2": no spaCy anywhere; nothing is pinned.
- l.32 "Face service: gfpgan 1.3.8": not in `requirements.txt`.
- l.33 "Document service: pytesseract 0.3.10": not used; OCR is `rapidocr-onnxruntime`.
- l.34 ledger "standalone": in both compose files it shares the app database.
- l.70 and rules l.18: sentence ends in empty back-ticks.

#### .agents/rules/00-crimenet.md
- l.30 "No secrets in repo; only `.env.example`": `server/.env.test` is tracked (dummy values).
- l.26 "No PII in vector metadata": `scripts/vector-migrate.ts:72` writes narrative text into metadata.
- l.35 "`bun test --isolate` — all pass": not checked here; CI cannot show it (section 1.5).

#### docs/CHANGELOG.md
- l.4 "Added compose.prod.yml with network isolation and TLS": no such file; no TLS in any compose file.

#### docs/DEPLOYMENT-TOPOLOGIES.md
- l.10 "Postgres 15 (Docker)": no Postgres service.
- l.20, 24, 31, 36 `VECTOR_STORE=pgvector`: `env.ts:109` allows only `pinecone`; there is no pgvector store file.
- l.33 "Local TSA or RFC 3161": the adapter is never called and sends an invalid request.
- l.44 "self-check at startup to ensure no external dependencies": `startup-check.ts` only prints labels.

#### docs/STATUS.md
- l.7 "OCR (Tesseract)": OCR is RapidOCR in the Python service.
- l.8 "using spaCy and IndicNER": GLiNER + IndicNER + regex; no spaCy.
- l.13 "InsightFace + Pinecone ... `/api/face-recognition`": default engine is OpenCV SFace; the router is mounted at `/api/faces` (`server/src/routes/index.ts:68`).
- l.15 "same-database hash chain": the service's own files say dedicated database; compose shares it and that breaks.
- l.20 "completely eliminating untyped `fetch` and `as any` casts": 63 `as any` and 29 `fetch(` in `client/` outside the generated file.
- l.21 "dropping placeholder UI fixtures": `client/features/security/components/ledger/ledger-explorer.tsx:121,128,187,194` falls back to `1428` and a made-up hash.
- Every row has broken characters ("â€”").

#### docs/architecture.md
- l.3 "the real data flow": leaves out document-analysis-service and MinIO; shows the ledger as a box without its database.

#### docs/auth-onboarding.md (spot-checked)
- l.16 "`/sign-up?token=XYZ` ... submits the desired credentials": sign-in is Google SSO with an e-mail allow-list (`server/src/auth/invite-only.hook.ts`); no such page was found under `client/app`.
- l.26 `POST /api/evidence/upload`: the route is `POST /api/evidence/cases/:caseId` (`evidence.routes.ts:52`).

#### docs/compliance/*
- `cert-in-dpdp-mapping.md` l.4: the runbook is at `server/docs/runbooks/incident-response.md`, not `docs/runbooks/`. l.6 "Chrony container in `compose.prod.yml`": neither exists.
- `stride-dfd.md` l.5-6, 17 Traefik and `compose.prod.yml`: neither exists; all traffic in compose is plain HTTP.
- `vapt-checklist.md` l.2 "TLS 1.2+ Enforced": no TLS configured. l.5 "Audit logs anchored": no caller ever sends type `AUDIT_BATCH`; no audit anchoring job found.
- `admin-guide.md` l.2: only `/admin/users` and `/admin/audit-log` pages exist.

#### docs/demo-script.md
- l.26 `docker compose up -d`: cannot build.
- l.43-45 "Dev Auth / Passwordless": no such sign-in in `server/src`; Google OAuth values are required (`env.ts:60-69`).
- l.59, 143 "anchored to an immutable ledger", "Merkle-hashed": no checkpoint is ever built; rows can be changed with their hash; signatures are never checked.
- l.154 `OPENAI_API_KEY`: it is `LLM_API_KEY`.

#### docs/dlp.md
- l.45 "`invisible-watermark` (Apache-2.0)": the library is not installed; licence is MIT (unverified).
- l.52-58 "Robustness (measured, not guaranteed)": nothing was measured; the feature returns the original file.
- l.48 "First 64 bits embedded per delivery": only if the library were installed.
- l.220-222 `/api/tripwires`: no such mount in `routes/index.ts:50-91` (maybe under `/api/dlp`; not traced).
- l.103 "Anchored on the ledger": type `DOWNLOAD_RECEIPT` is rejected with 400.

#### docs/ethics-privacy-governance.md
- l.12 "K-anonymity redaction algorithm": `server/src/security/pii-redaction.service.ts:24` replaces the name with `Redacted-Civilian-<hash>`; that is pseudonymisation.

#### docs/evidence-vault.md
- l.28 `POST /api/access/requests`: real path `/api/access-requests`.
- l.24 "ledger-backed immutable timeline": see ledger defects.

#### docs/hash-chain-consortium-design.md
- l.4 "A four-org Hyperledger Fabric network": no Fabric code or config in the repo.
- l.27 "append-only Postgres tables (`LedgerAnchor` and `WarrantAccess`)": the ledger tables are `ledger_entry`, `ledger_checkpoint`, `warrant_access`; nothing stops UPDATE/DELETE; `warrant_access` is updated in place. "simulating block generation": there are no blocks.

#### docs/identity-resolution-model.md
- l.3 `face-identity-resolution.service.ts`: no such file.
- l.7 "defined in `schema.prisma`": the schema is split under `server/prisma/schema/`.
- l.13 face thresholds 0.65 / 0.85: face tiers come from `server/face-calibration.json` (0.45/0.55 and 0.50/0.65), and that file is fabricated.

#### docs/map-tiles.md
- l.32 `/api/map/jurisdictions`, l.174 and 198 `/api/map/geocode`: `server/src/routes/map.routes.ts` has only `/zones` (l.21).
- l.44 `npm install -g pmtiles`: gives the JS library, not the CLI with `extract/convert/show/verify` (unverified).
- l.47 the URL is a whole-planet build of an old date, not an India extract (unverified).
- l.29 "Maps and Surveys Act, 1961; IT Act 2000 §66A/66F": doubtful legal citations (66A was struck down in 2015); needs a lawyer, not a code fix.

#### docs/rag-pipeline.md
- l.17, 28 `query-graph.service.ts`; l.19 `memory.service.ts` (mem0); l.22 `hyde.service.ts`; l.25 `corrective-rag.service.ts`: none of these files exist.
- l.59 "Every mem0 memory call": no mem0 in the code.
- l.61 `docs/posthog-security.md`: does not exist.
- l.70 "Legacy remains the safe default": default is `agentic` (`env.ts:151`, `.env.example:87`).
- l.44-45 "in-memory MemorySaver": there is now `server/src/nl-query/prisma-checkpointer.ts` (extends MemorySaver); the text is out of date.

#### docs/rbac-policy.md
- l.6 "three specific roles": the enum has six (`server/prisma/schema/auth.prisma:55-62`).
- l.19 "`requireWarrantAccess()` middleware": the middleware is `requireWarrant(resource)` (`server/src/auth/rbac.middleware.ts:84-98`). "cryptographically signed warrant exists on the ledger": the check is a row in `warrant_access` with status ACTIVE; no signature is checked, and a revoked warrant stays ACTIVE.
- l.17 says the case id is taken from `req.body.caseId`; rule d.2 forbids that.

#### docs/security-audit-center.md
- l.17 "Built without faking logic": hard-coded fallback numbers and hash in the ledger explorer (see STATUS.md).
- l.6 "external checkpoint": no checkpoint is ever created.

#### docs/synthetic-test-data.md
- l.42 `bun run scripts/import-folder-dataset.ts`: the script does not exist.

#### docs/vector-search-pinecone.md
- l.7 "the build spec suggested a single Pinecone index": `build-spec-v5.md` §8.1 (l.728-738) specifies two indexes.
- l.10-11 index names `crimenet-narratives`, `crimenet-faces`: defaults are `PINECONE_INDEX_NAME` (no default) and `crimenet-face-index`.
- l.11, 15 "ResNet/FaceNet", "dlib/FaceNet": engines are SFace and InsightFace.
- l.18 Euclidean metric for faces: the face index is created with `cosine` (`provision-vector-indexes.ts:49`).

#### docs/CDR-ANALYSIS.md
- l.36 "a BRIN index on `occurredAt`": no BRIN in `server/prisma`.

#### docs/build-spec-v5.md (spec; these parts do not describe the repo)
- §I.7 l.387-391: Fabric Gateway SDK; endpoints `/anchor-hash`, `/verify-hash`, `/grant-access`; §6 l.661 `/verify-warrant`. Real routes: `/anchor`, `/anchor/proof/:id`, `/anchor/verify-chain`, `/anchor/tx-history`, `/anchor/checkpoint`, `/warrant/grant`, `/warrant/revoke/:id`, `/warrant/verify`.
- l.412 Tesseract.js; l.413 spaCy; l.414 InsightFace 512-d as the only engine; l.417 index names `face-embeddings` / `case-narratives`; l.422 Google Maps; l.426 Vault; l.427 Traefik mTLS; l.436 compose with Postgres, Inngest Dev Server and Fabric peers; `PINECONE_HOST`.
- l.3 `schema.dbml`: no such file. l.852 `scripts/provision-pinecone-indexes.ts`: real file is `server/scripts/provision-vector-indexes.ts`. Folder names `backend/`, `web/`, `web/middleware.ts`, `db/prisma.client.ts`: real ones are `server/`, `client/`, `client/proxy.ts`, `server/src/lib/db.ts`.
- l.1008 "`GET /healthz` checking Postgres, Neo4j, and Pinecone": `/healthz` returns a fixed ok; the checks are in `/readyz` (`health.routes.ts:28-82`).
- l.769-775 Postgres row first with `pineconeSyncedAt` NULL, then an Inngest upsert: `face-processing.service.ts:69` sets `pineconeSyncedAt` at insert, before the upsert.
- l.603-609 three roles: six exist.
- l.1030-1049 personal chat links and notes are in the file.

#### Statements inside code files in scope
- `ledger-service/index.ts:2-12` "tamper-PROOF anchoring" with `LEDGER_EXTERNAL=rfc3161`: the variable changes nothing.
- `ledger-service/migrations/001_init.sql:7`: hash formula is not what the code does.
- `face-recognition-service/engines/sface_engine.py:41-42` "in production, these are baked into the Docker image": they are not (`Dockerfile:15`).
- `document-analysis-service/watermark_ops.py:13-17` and `render.py:10` ("already in requirements.txt"): false.
- `face-recognition-service/scripts/calibrate-faces.py:60` "Calibration successful": no calibration happens.

---

### 5. Top defects by severity

#### Blocker (the stack cannot start or a core flow can never work)

1. `server/Dockerfile:7` builds `./src/index.ts`; the entry is `server/src/app.ts` (`server/package.json:81-83`). Fix: build `./src/app.ts`, run the built file.
2. `client/Dockerfile:10` needs `.next/standalone`; `client/next.config.ts:8-17` has no `output: "standalone"`, and `BACKEND_URL` (l.6, 13) is undefined at build time. Fix: add the output mode and pass `BACKEND_URL` as a build arg.
3. `server/Dockerfile:17`, `client/Dockerfile:16`: `--healthcheck` is implemented nowhere. Fix: a real HTTP check (`bun -e "fetch(...)"`), as the dev file already does at l.121.
4. Ledger and server share one database and both own `warrant_access`: `ledger-service/migrations/001_init.sql:44-59` vs `server/prisma/schema/ledger.prisma` (`@@map("warrant_access")`); `docker-compose.dev.yml:71,88,92`; `.env.example:166` is ignored by `ledger-service/index.ts:28,56`. Fix: make the ledger read `LEDGER_DATABASE_URL` (own database or schema) and rename the table.
5. Ledger signing key: `docker-compose.yml:68`, `docker-compose.dev.yml:73` point to `/tmp/ledger-signing.key`, which nobody creates (`index.ts:31-39` only helps when the variable is unset; `chain.ts:9` then throws). Every `POST /anchor` is 500. Fix: mount a secret, or generate and persist the key on a volume, and expose the public key.
6. Ledger image skips migrations: `index.ts:59-60` vs `Dockerfile:12` (unverified). Fix: resolve from `process.cwd()` and fail loudly when the folder is missing.
7. NER contract: `server/src/nlp/ner-client.service.ts:45` sends `{texts}`; `ner-service/main.py:16-17,44` wants `{text}`. Fix one side (batch endpoint in the service is the smaller change for the pipeline).
8. Face pipeline: (a) `face-processing.service.ts:34-41` and `face-recognition.controller.ts:130-140` send npm `form-data` through `fetch` without its headers; use the built-in `FormData` + `Blob` as the document callers do. (b) 128-d default engine vs 512-d index (`sface_engine.py:65-66` vs `provision-vector-indexes.ts:45-50`). Fix: create the index from the engine's `dim`.
9. Face service cannot start from `docker-compose.yml`: `.env.example:41` + `main.py:16-22`, and `read_only` (l.99) vs model download (`sface_engine.py:17,43-54`; `Dockerfile:15`). Fix: gate only the insightface engine; bake the two ONNX files into the image.
10. `docker-compose.yml` wiring: all service URLs, `NEO4J_URI`, `S3_ENDPOINT` stay `localhost` (`.env.example:45,47,49,67,81,98`), and `PORT=4000` (`.env.example:162`) moves the ledger and the client to port 4000. Fix: set per-service `environment` with Docker DNS names; stop giving the full `.env` to every container.
11. Neo4j: allowlist (`docker-compose.yml:125-126`, `docker-compose.dev.yml:8-9`) blocks `gds.graph.project`, `gds.util.asNode`, and APOC is not installed although `ownership.writer.ts:18` uses `apoc.merge.node`. Fix: `gds.*` (and `apoc.merge.*` with the APOC plugin, or remove the APOC call).
12. No Postgres and no Inngest service for local use; `README-DEPLOY.md:3-4` points to a file and a profile that do not exist. Without Inngest no ingestion, NER or face job ever runs.
13. `.env.example` blank optional keys (l.18, 24, 153, 156, 158) fail validation (`env.ts:46,54,227,231,233`): `cp .env.example .env` can never start the server. Fix: comment them out, or treat empty strings as undefined in `env.ts`.
14. Ledger anchor types: `anchor.ts:6-10` rejects `AccessDecision`, `export`, `DOWNLOAD_RECEIPT`, `COURT_ERASURE`; `ledger-client.service.ts:109-118` hides the 400. Access decisions, exports, download receipts and erasure certificates are never anchored.
15. Warrant revocation does not reach the ledger: `warrant.controller.ts:284` sends a cuid, `warrant.ts:40-44` needs its own UUID, the error is swallowed. A revoked warrant keeps passing `/warrant/verify`. Security defect.
16. `docker-compose.dev.yml:55-58`: document service has no S3 credentials (`render.py:30-31` falls back to `dummy`): the secure viewer (`/render`) always fails.
17. `docker-compose.dev.yml:213` maps `8001:8001`; the face service listens on 8000.
18. CI cannot pass and cannot fail honestly: `.github/workflows/main.yml:19` (no Prisma generate), l.45 (Python failures hidden), l.77-87 (integration job). `document-analysis-service/test_doc.py:49-53` is a syntax error; `face-recognition-service/test_face.py` cannot import `main`.

#### Major

19. Ledger gives no real tamper evidence: `chain.ts:139-151,178-197` check no signature and no link between rows; no public key is published; `created_at` is outside the hash; no append-only protection in `001_init.sql`.
20. Checkpoints and external anchoring are dead: `/anchor/checkpoint` has no caller, `adapter.ts` is never used, `rfc3161.ts:18-19` sends an invalid request, `immudb.ts`/`nbf.ts` only throw. `docker-compose.yml:66` still sets `LEDGER_EXTERNAL=rfc3161`.
21. `chain.ts:255`: checkpoint conflict updates the root and keeps the old signature.
22. Ledger `/health` behind auth (`index.ts:45-54,82`) and no healthcheck anywhere.
23. Invisible watermark is a silent no-op (`watermark_ops.py:78-81`, `requirements.txt`), and trace "confidence" would accuse random images (`watermark_ops.py:136-138`).
24. `calibrate-faces.py` and `server/face-calibration.json`: invented thresholds presented as calibration.
25. Fail-open service keys: `ner-service/main.py:12` (`test-key`), `document-analysis-service/main.py:28`, `render.py:28`, `watermark_ops.py:32` (`fallback`).
26. Every container receives the whole `.env` (`docker-compose.yml` env_file blocks): database URL, LLM key, auth secret go to the client and the Python services.
27. `ner-service/Dockerfile:15` wrong health path; weights for NER and face are downloaded at every start (`ner-service/Dockerfile:12`, `face-recognition-service/Dockerfile:15`); `/readyz` reports ok with no model loaded (`main.py:81-83`, `models.py:6-18`).
28. NER quality: date order (`rules.py:105`), over-matching (`rules.py:65,69,73`), raw Aadhaar in `text` and weak mask (`rules.py:43,114`), kinship capture (`rules.py:78,127-128`).
29. `/ner` 404 and `/transliterate` 422 (unverified) make Hindi name resolution fall back silently (`cypher-generator.service.ts:52`, `transliterate.service.ts:16-20`).
30. Document service: no `qpdf`/`libreoffice`/font in the image (`Dockerfile:9`), `/enhance-image` deskew (`main.py:113-117`), OCR has no Indic model (unverified), no `confidence` in the reply.
31. `server/src/routes/ledger.routes.ts:76` verify-hash uses the resource id as the entry id: can never verify.
32. Unpinned Python dependencies (`ner-service/requirements.txt` all; six in the document service; `onnxruntime` in face) and `:latest`/floating image tags (`bitnamilegacy/minio:latest`, `minio-client:latest`, `alpine`, `oven/bun:1`, `neo4j:5-community`).
33. `docker-compose.dev.yml:166-167` bucket creation ignores custom MinIO credentials; `docker-compose.yml` never creates the bucket.
34. CI security job: `trivy-action@master` (l.54), gitleaks without token or full history (l.63).
35. `sface_engine.py:70`: shared detector resized per request in a thread pool (race), and no down-scaling of large images.
36. `scripts/vector-migrate.ts:4` imports a file that does not exist.
37. Docs: section 4 (README, README-DEPLOY, STATUS, rag-pipeline, vector-search, hash-chain, compliance files, synthetic-test-data).

#### Minor

38. `ledger-service/src/db.ts` dead; `models.py:4`, `render.py:117`, `chain.test.ts:2` unused names.
39. `immudb.ts`, `nbf.ts` not valid UTF-8; `docs/STATUS.md` mojibake.
40. `.dev-signing.key` not in any `.gitignore`.
41. `ledger-service/package.json` has no scripts; `@types/bun: latest`.
42. Bad input gives 500 instead of 400: `anchor.ts:44,70`, `warrant.ts:43`, `render.py:159`, `face main.py:69`.
43. Missing service key gives 422 instead of 401 in all three Python services (`Header(...)`).
44. `warrant.ts:68` GET with a write; `index.ts:47-50` length check in characters.
45. `render.py:114-125` overlapping watermark rows; `render.py:128` fixed "RESTRICTED COPY"; `render.py:149` blocking work in `async def`.
46. `main.py:55,89` (document) builds the OCR engine per request; `main.py:118-121` (face) restored embeddings.
47. Tests: fake pool and tautology (`chain.test.ts:20-74`, `merkle.test.ts:40-47`); NER tests need the network.
48. `scripts/generate-api-types.sh` not executable; `.env.example:161` stray line; `build-spec-v5.md:1030-1049` private chat links in a tracked doc.
49. `face main.py:20` vs `insightface_engine.py:13`: two opposite licence messages.

---

### 6. Not verified

- Anything that needs a run: no install, build, container or test was executed (Docker is not on this machine).
- Image facts: tags `oven/bun:1.3.14` and `-distroless` exist; ENTRYPOINT of the distroless image; behaviour of `bitnamilegacy/minio` with `command: server ...` and whether it has `curl`.
- Bun bundler: value of `import.meta.dir` inside `dist/index.js`; bundling of `pg` with its optional native module.
- Python library behaviour from memory, not from a run: `cv2.minAreaRect` on int64 points; CairoSVG on an SVG with no size; FastAPI answer to a JSON body sent without a JSON content type; RapidOCR default languages; `rapidocr-onnxruntime` pulling `opencv-python`; `insightface` + `albumentations` + `pydantic==2.6.3` resolution; licence of `invisible-watermark`; gated state of `ai4bharat/IndicNER`; where `insightface` stores weights for uid 1001.
- Neo4j: exact effect of the allowlist on functions and of the empty `unrestricted` setting.
- `prisma db push` behaviour on the foreign ledger tables (drop without prompt when empty).
- Whether a second warrant approval really reaches the anchor call a second time.
- docs not checked line by line against code outside my scope: `graph-schema.md`, `need-to-know.md`, `insider-threat-program.md`, `dashboard.md`, `CDR-ANALYSIS.md` (only the points listed in section 4).
- Legal statements in `docs/map-tiles.md`, `nbf.ts`, `immudb.ts`.
