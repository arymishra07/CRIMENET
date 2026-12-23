# CrimeNet Agent Rules

> **Source of truth for all AI coding agents working on this repo.**
> Read this file before touching any code. Do not infer conventions from a single file you happen to open first.

---

## a. Stack and Versions

| Layer | Technology | Version |
|-------|-----------|---------|
| Server runtime | Bun | 1.3.14 (pinned) |
| Server framework | Express | ^5.3.0 |
| Server ORM | Prisma | 7.10.0 |
| Server DB driver | pg | ^8.23.1 |
| Primary database | Neon PostgreSQL |
| Graph database | Neo4j | 5-community, neo4j-driver ^6.3.2 |
| Vector store | pgvector in Postgres 17 (local stack); Pinecone if chosen | @pinecone-database/pinecone 9.0.0 |
| Job queue | Inngest | ^4.28.0 |
| Auth | better-auth | 1.7.30 |
| Validation | Zod | ^4.6.7 |
| LLM | openai | ^7.75.0 |
| LangChain core | @langchain/core | ^1.5.5 |
| LangGraph | @langchain/langgraph | ^1.8.1 |
| LangChain OpenAI | @langchain/openai | ^1.8.8 |
| Object storage | @aws-sdk/client-s3 | ^3.1191.0 (any S3 API; the local stack uses versitygw) |
| Rate limiting | express-rate-limit | ^8.7.6 |
| Client framework | Next.js | 16.5.2 (built with Bun, runs on Node 24) |
| Client language | React | 19.2.8 |
| Client queries | @tanstack/react-query | ^5.108.7 |
| NER service | FastAPI | 0.168.1 + gliner 0.2.30 + transformers 5.25.0 |
| Face service | FastAPI | 0.133.0 + insightface 0.7.3 + opencv 4.9.0.80 |
| Document service | FastAPI | 0.133.0 + opencv 4.9.0.80 + pytesseract 0.3.10 |
| Ledger service | Express | ^5.3.0 + pg ^8.23.1 (standalone, no Prisma) |
| TypeScript | typescript | ^5.9.3 (strict mode, verbatimModuleSyntax on) |

---

## b. Conventions

### Imports
- All ESM imports within the server must end in `.js` — even when the source file is `.ts`. This is a Bun/Node ESM requirement.
- Use `import type` for any import that is type-only. `verbatimModuleSyntax` is enabled: a value import that is only used as a type will cause a build error.
- Prisma client AND enums come from `server/src/generated/prisma/client.js`, NOT from `@prisma/client`.

### Express handlers
- All route handlers go through the `asyncHandler` wrapper. Errors use `AppError` static factories with signature `(statusCode: number, message: string)` — status code FIRST, message second.
- Responses: use `AppResponse` static methods (`ok`, `created`, `accepted`, `noContent`). Never call `res.json()` directly in controllers.

### Validation
- Use Zod 4. Config/env validation is the only place that throws at startup.

### Configuration
- All env vars are accessed through `server/src/env.ts` only. Never read `process.env` directly in application code.

### Logging
- Once P06 lands: use pino. Never use `console.log/warn/error` with user data or PII.

### File size
- **Hard limit: 500 lines per source file** (`.ts`, `.tsx`, `.py`, `.prisma`). Exceptions require an entry in `server/scripts/size-allowlist.json`.

---

## c. Known Traps (All Reproduced in This Codebase)

- **Zod 4**: `z.coerce.boolean()` turns string "false" into true — use `z.stringbool()`. `.partial()` re-applies `.default()` values, causing silent field resets on PATCH — build update schemas from a base object without defaults. `z.string().cuid()` is deprecated — use `z.cuid()`.
- **Pinecone SDK 9.x**: `index.upsert({ records })`, `index.fetch({ ids })`, `index.deleteMany({ ids })`. Passing raw arrays throws PineconeArgumentError. Do NOT use `PineconeStore` from `@langchain/pinecone` — targets SDK 5, breaks on SDK 9.
- **LangChain PromptTemplate**: `{x}` in template string is a variable. Never interpolate user/document text into the template string; pass it as an input variable.
- **Express 5**: `req.body` may be undefined; `req.query` values may be arrays.
- **Neo4j GDS**: `gds.graph.project.cypher` is deprecated (use Cypher-projection aggregation). `gds.linkprediction.*.stream` procedures do not exist. Neo4j Community has no RBAC — case scoping is enforced in our Cypher via ``.
- **Inngest**: code outside `step.run` re-executes on every replay; step outputs are size-limited — persist big payloads in Postgres/R2 and pass IDs.
- **Python services**: wire header must be exactly `X-Internal-Service-Key`. FastAPI converts it to `x_internal_service_key` internally.
- **InsightFace**: `buffalo_l` and other pretrained models are non-commercial research only. The face engine must stay swappable. NOTE: You must set FACE_MODEL_LICENSE_ACK=true in env to start the face-recognition-service, acknowledging this legal blocker before commercial deployment.

---

## d. Security Invariants

1. **Deny by default.** All routes require `requireAuth` + `requirePermission`.
2. **Authorization uses the target resource's caseId**, not a client-supplied one. Fetch the resource first, extract its caseId, then check.
3. **No raw PII in vector metadata or logs.** Pinecone metadata stores IDs only.
4. **LLM output is never executed as free-form Cypher/SQL.** All generated Cypher goes through `validateCypherString` first.
5. **Graph writes require human approval.** Proposals go to Postgres first, approved via `/api/nl-query/:threadId/resume`.
6. **Every read/write of case data is audited.** Call `logAuditAction` with correct `AuditAction` value.
7. **No secrets in the repository.** Only `.env.example` with placeholders is committed.
8. **Timestamps stored in UTC, displayed in IST (Asia/Kolkata, UTC+5:30).**

---

## e. Commit Protocol

1. `bun run typecheck` in `server/` — must pass with zero errors.
2. `bun test --isolate` in `server/` — all tests must pass.
3. `bun run check:size` in `server/` — no file over 500 lines (outside allowlist).
4. Commit as a single conventional commit: `<type>(<scope>): <description>`.
5. **Never push.**
6. One commit per task. Do not bundle unrelated changes.

---

## f. Definition of Done

A task is done when ALL of the following are true:

- [ ] New/modified code compiles with zero TypeScript errors (`bun run typecheck`).
- [ ] All unit tests pass (`bun test --isolate`). New behaviour has corresponding tests.
- [ ] No file exceeds 500 lines (`bun run check:size`).
- [ ] The endpoint/feature is gated behind `requireAuth` + `requirePermission`.
- [ ] Every case data access calls `logAuditAction`.
- [ ] No `console.log` with user data; no PII in logs or vector metadata.
- [ ] No secrets committed; `.env.example` updated if new env vars were added.
- [ ] `AGENTS.md` is still accurate (update if you changed a convention).
- [ ] Changes are committed in a single conventional commit. Not pushed.
