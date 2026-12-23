# CrimeNet Workspace Rules (condensed from AGENTS.md sections b-e)

## b. Conventions
- Server ESM imports end in `.js` even when source is `.ts`.
- `import type` for type-only imports (verbatimModuleSyntax is on).
- Prisma client + enums from `server/src/generated/prisma/client.js`, NOT `@prisma/client`.
- All route handlers use `asyncHandler` wrapper.
- `AppError` signature: `(statusCode, message)` — status code FIRST.
- Responses via `AppResponse` (never raw `res.json()`).
- Env vars only via `server/src/env.ts`.
- File hard limit: 500 lines. Run `bun run check:size` before committing.

## c. Known Traps
- **Zod 4**: `z.coerce.boolean()` makes "false" -> true. Use `z.stringbool()`. `.partial()` re-applies defaults (silent PATCH resets). `z.string().cuid()` deprecated; use `z.cuid()`.
- **Pinecone SDK 9.x**: all methods take an object argument, not a raw array (`{ records }`, `{ ids }`). Do NOT use `PineconeStore` from `@langchain/pinecone`.
- **LangChain PromptTemplate**: never interpolate user text into template strings; use input variables.
- **Express 5**: `req.body` may be undefined; `req.query` values may be arrays.
- **Neo4j**: `gds.graph.project.cypher` deprecated; Community has no RBAC; every MATCH needs ``.
- **Inngest**: side effects must be inside `step.run`; step outputs are size-limited.
- **Python services**: wire header `X-Internal-Service-Key` (exact casing).
- **InsightFace**: non-commercial research license only; keep engine swappable.

## d. Security Invariants
1. Deny by default — every route needs `requireAuth` + `requirePermission`.
2. AuthZ derives caseId from TARGET resource, never from `req.body.caseId`.
3. No PII in vector metadata or logs (store IDs only in Pinecone).
4. LLM Cypher output goes through `validateCypherString` before execution.
5. Graph writes need human approval (Postgres proposal -> resume endpoint).
6. Every case data access calls `logAuditAction`.
7. No secrets in repo; only `.env.example` with placeholders.
8. Timestamps: store UTC, display IST (Asia/Kolkata).

## e. Commit Protocol
1. `bun run typecheck` — zero errors.
2. `bun test --isolate` — all pass.
3. `bun run check:size` — no file over 500 lines.
4. Single conventional commit per task: `<type>(<scope>): <desc>`.
5. Never push.
