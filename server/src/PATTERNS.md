# CrimeNet — Code Patterns Guide

> **For AI assistants and human developers alike.**
> Read this file before writing or reviewing any server-side code in this repo.
> Every decision here is intentional — follow these patterns consistently.

---

## 1. Separation of Concerns

The server is split into strict layers. Each layer has one job.

```
HTTP request
    ↓
routes/          ← maps URL + method to handler; applies middleware + asyncHandler
    ↓
controllers/     ← validates input, calls services/repos, sends response
    ↓
services/        ← business logic and orchestration; no HTTP, no DB
    ↓
repositories/    ← Postgres interactions ONLY; no business logic
    ↓
lib/             ← external client singletons (Pinecone, R2, Prisma, Inngest)
```

**Rules:**
- Controllers NEVER import from other controllers.
- Services NEVER import from routes or controllers.
- Repositories NEVER call services — only `prisma.*`.
- `lib/` exports singletons only; no business logic lives there.

---

## 2. Route Files (`src/routes/`)

```ts
// ✅ Correct pattern
import { asyncHandler } from '../utils/async-handler.js';
import { uploadEvidence } from '../controllers/evidence.controller.js';

evidenceRouter.post('/upload', requireAuth, uploadSingleFile, asyncHandler(uploadEvidence));
```

- **`asyncHandler` is applied in the route file, not in the controller.**
- Each feature gets its own file: `evidence.routes.ts`, `case.routes.ts`, etc.
- All routers are mounted in `routes/index.ts` via `registerRoutes(app)`.
- `app.ts` only calls `registerRoutes(app)` — it never defines routes inline.

---

## 3. Controllers (`src/controllers/`)

```ts
// ✅ Correct pattern — plain async function, no asyncHandler wrapper
export async function uploadEvidence(req: Request, res: Response): Promise<void> {
  const { caseId } = uploadEvidenceBodySchema.parse(req.body); // throws ZodError on failure
  // ... business logic calls ...
  AppResponse.accepted(res, 'Queued.', { evidenceFileId });
}
```

- Controllers are **plain `async` functions** — no `asyncHandler` wrapper.
- Use `schema.parse(req.body)` — **never `.safeParse()` + manual if-block** unless you need the error shape for custom logic. `ZodError` propagates to `next(err)` via `asyncHandler` in the route, where the global error handler formats it.
- Throw `AppError.notFound()` / `AppError.badRequest()` etc. for domain errors. Never `res.status(404).json(...)` inline.
- Call `AppResponse.ok()` / `AppResponse.accepted()` etc. for success — never `res.status(200).json(...)` inline.

---

## 4. Zod Validation (`src/validations/`)

```ts
// src/validations/evidence.validation.ts
export const uploadEvidenceBodySchema = z.object({
  caseId:     z.string().trim().min(1, 'caseId is required'),
  sourceType: evidenceSourceTypeSchema,
});

// Always export inferred types alongside schemas
export type UploadEvidenceBody = z.infer<typeof uploadEvidenceBodySchema>;
```

- **One validation file per feature** — `evidence.validation.ts`, `case.validation.ts`, etc.
- Shared enums (e.g., `evidenceSourceTypeSchema`) live in the same file as the schemas that use them. If an enum is shared across 2+ features, extract it to `validations/shared.validation.ts`.
- Always export `z.infer<typeof schema>` types alongside schemas — controllers import the type, not the shape.
- Validation schemas mirror Prisma enums rather than duplicating string literals directly.

---

## 5. Error Handling (`src/types/app-error.ts`)

```ts
// ✅ Throw AppError static factories — never construct Error manually
throw AppError.notFound(404, `Case "${caseId}" not found.`);
throw AppError.badRequest(400, 'No file uploaded.', { field: 'file' });
throw AppError.internal(500, 'Unexpected failure in R2 upload.');
```

- **Never** `throw new Error('...')` in controllers or services — use `AppError`.
- The global error handler (`middleware/error-handler.middleware.ts`) handles:
  - `AppError` → status code + message + optional details
  - `ZodError` → 400 + flattened field errors
  - `MulterError` → 400 + message
  - Everything else → 500 (logged server-side)

---

## 6. Responses (`src/types/app-response.ts`)

```ts
AppResponse.ok(res, 'Cases fetched.', cases);        // 200
AppResponse.created(res, 'Case created.', newCase);  // 201
AppResponse.accepted(res, 'Queued.', { jobId });     // 202
AppResponse.noContent(res);                          // 204
```

- Always use `AppResponse` static methods — never `res.json()` or `res.status().json()` directly in controllers.
- The response envelope is always `{ success: boolean, message: string, data: T | null }`.

---

## 7. Async Background Pipeline — Inngest (`src/inngest/`)

```
Controller fires event → responds 202 immediately
    ↓ (async, decoupled)
Inngest function receives event → runs step-by-step
    ↓
Step 1: chunk-source      — download from R2, run rawChunk
Step 2: save-chunks-to-pg — batchCreateNarrativeEmbeddings
Step 3: embed-and-index   — addDocumentsToNamespace (Pinecone)
Step 4: mark-synced       — stamp pineconeSyncedAt
```

**Rules:**
- **Event types** live in `inngest/types.ts` only. Use `eventType()` + Zod schema for type-safe events.
- **Never define event types in `inngest/client.ts`** — `client.ts` exports only the `Inngest` singleton.
- Each Inngest step calls **a single service function** from `services/process-source.service.ts`. Steps are not inline lambdas with logic — they are thin wrappers.
- Use `step.run('descriptive-name', () => serviceFunction(args))`. The name appears in the Inngest dashboard for debugging.
- Return a structured object from the function — it surfaces in the Inngest dashboard.

```ts
// ✅ Correct step pattern
const chunks = await step.run('chunk-source', () =>
  chunkSourceFile({ r2ObjectKey, fileName, mimeType, evidenceFileId }),
);

// ❌ Wrong — inline logic belongs in a service
const chunks = await step.run('chunk-source', async () => {
  const buffer = await downloadAsBuffer(r2ObjectKey);
  return rawChunk({ buffer, fileName, mimeType });
});
```

---

## 8. Parser System (`src/parsers/`)

The parser pipeline is closed for modification, open for extension (Open/Closed Principle).

```ts
// To add a new file type:
// 1. Create src/parsers/<type>/extract-<type>.ts — pure extraction function
// 2. Create src/parsers/<type>/chunk-<type>.ts   — FileParser + self-registration
// 3. Add import './src/parsers/<type>/chunk-<type>.ts' in parsers/index.ts

// Self-registration pattern (in chunk-<type>.ts):
registerParser(myParser); // called at module top-level on import
```

- `rawChunk(doc: RawDocument)` is the **only public entry point** for the entire parsing pipeline. Callers never touch concrete parsers.
- Parsers are **pure functions** — no DB calls, no HTTP, no side effects beyond reading the buffer.
- Image-specific metadata (`containsFace`, `faceCount`, `imageDescription`) is set in chunk metadata and read downstream by services — parsers never write to the DB.

---

## 9. Vector Store — LangChain + Pinecone (`src/lib/pinecone.ts`)

```ts
// ✅ Always use the abstracted helper — never call PineconeStore directly
await addDocumentsToNamespace({
  namespace: `case:${caseId}`,  // Pinecone namespace = per-case
  documents,                    // LangChain Document[] with rich metadata
  ids,                          // PG CaseNarrativeEmbedding.id values (= vector IDs)
});
```

**Namespace strategy** (non-negotiable):
- `case:{caseId}` — all text chunks from all evidence files belonging to one Case.
- `station:{policeStationId}:faces` — face embeddings scoped to a police station for RBAC filtering.
- The PG row's own `id` IS the Pinecone vector ID — no mapping table needed (per schema §8 design note).

---

## 10. File Storage (`src/lib/r2.ts`)

```ts
// R2 object key format — always follow this convention
const r2ObjectKey = `cases/${caseId}/evidence/${evidenceFileId}${ext}`;

// Upload (sync in controller — fail fast)
const key = await uploadStream(r2ObjectKey, buffer, mimeType);

// Download (in Inngest steps — async, retried automatically)
const buffer = await downloadAsBuffer(r2ObjectKey);
```

**Current status:** Cloudflare R2 is the active storage backend (`lib/r2.ts`).
`lib/cloudinary.ts` has been removed. Cloudinary env vars are commented out in `.env`.

**To switch to Cloudinary temporarily (if R2 keys are unavailable):**
1. Add Cloudinary vars to `.env`, comment out R2 vars.
2. Re-create `lib/cloudinary.ts` with matching function signatures.
3. In `controllers/evidence.controller.ts`: swap `uploadStream` → `uploadToCloudinary`.
4. In `services/process-source.service.ts`: swap `downloadAsBuffer` → `downloadFromCloudinary`.
5. No other files need to change.

- Object keys follow: `cases/{caseId}/evidence/{evidenceFileId}{.ext}`.
- **Never store raw bytes in Postgres.** `EvidenceFile.r2ObjectKey` stores the object key only.
- `sha256Hash` is computed from the raw buffer before upload — used for deduplication and ledger anchoring.

---

## 11. Prisma / Database (`src/lib/db.ts`, `src/repositories/`)

```ts
// ✅ All DB access via repositories
import { createEvidenceFile } from '../repositories/evidence-file.repository.js';

// ❌ Never call prisma directly in a controller or service
import prisma from '../lib/db.js';
await prisma.evidenceFile.create(...); // only in repositories
```

Exception: repositories import `prisma` directly — that is their purpose.

- Extend `BaseRepository<T, CreateInput, UpdateInput, WhereInput, SelectInput>` in `repositories/base.repository.ts` for standard CRUD + pagination. 
  Example:
  ```ts
  class CaseRepository extends BaseRepository<Case, Prisma.CaseCreateInput, Prisma.CaseUpdateInput, Prisma.CaseWhereInput> {
    constructor() { super(prisma.case); }
  }
  export const caseRepository = new CaseRepository();
  ```
  This is the one exception to the 'named export async function' rule for repositories, specifically for base CRUD operations. Custom domain logic still goes in exported async functions or custom methods on the class.
- Use `createManyAndReturn` (Prisma 7) for bulk inserts that need IDs back.
- `pineconeSyncedAt: null` honestly surfaces "processing" state in the UI — never skip this.

---

## 12. TypeScript Constraints

This repo has strict TypeScript settings. These are non-negotiable:

| Setting | Impact |
|---|---|
| `verbatimModuleSyntax: true` | Use `import type` for type-only imports |
| `noUncheckedIndexedAccess: true` | Array access `arr[i]` returns `T \| undefined`; use `arr[i]!` or guard |
| `moduleResolution: "bundler"` | Local imports use `.ts` extension (NOT `.js`) in source, Bun resolves them |

```ts
// ✅ Type-only imports
import type { Request, Response } from 'express';
import type { EvidenceFile } from '../generated/prisma/models.js';

// ✅ Safe array access under noUncheckedIndexedAccess
const text = texts[chunkIndex]!.trim(); // non-null assertion safe — iterating within bounds
```

---

## 13. Naming Conventions

| Layer | File naming | Export style |
|---|---|---|
| Routes | `<feature>.routes.ts` | named export `const <feature>Router` |
| Controllers | `<feature>.controller.ts` | named `export async function` |
| Services | `<feature>.service.ts` | named `export async function` |
| Repositories | `<feature>.repository.ts` | named `export async function` |
| Validations | `<feature>.validation.ts` | named `export const <name>Schema` + `export type` |
| Lib | `<name>.ts` | named exports (singletons + helpers) |

---

## 14. Auth & RBAC Patterns (`src/auth/`, `src/env.ts`)

### Environment Variables
All env vars are validated at startup via `src/env.ts`. Never read `process.env.X` directly in `lib/` or anywhere else:

```ts
// ✅ Correct
import { env } from '../env.js';
const pineconeIndex = pinecone.Index(env.PINECONE_INDEX_NAME);

// ❌ Never
const key = process.env.PINECONE_INDEX_NAME!;
```

### Gating a route with RBAC
`requirePermission` is a factory — apply it in the route file, after `requireAuth`, never in controllers:

```ts
import { requireAuth } from '../middleware/require-auth.middleware.js';
import { requirePermission } from '../auth/rbac.middleware.js';

router.post(
  '/',
  requireAuth,
  requirePermission('userManagement', 'write'),  // ← in route, not controller
  asyncHandler(createInvite),
);
```

### Reading `role` from the session
`role` is a Better Auth `additionalField` — it is NOT on the base `Session.user` type.
Cast through a record to access it without a TS error:

```ts
const sessionUser = req.session.user as Record<string, unknown>;
const role = sessionUser['role'] as string | undefined;
```

### Station-scope helper
For write operations that are station-scoped (INSPECTOR only writes own station):

```ts
import { withStationScope } from '../auth/station-scope.middleware.js';

const where = withStationScope(role, policeStationId, { status: 'OPEN' });
// INSPECTOR → { status: 'OPEN', policeStationId: '<id>' }
// ADMIN     → { status: 'OPEN' }
```

**Exception:** `faceMatch` is scoped via Pinecone metadata filter (§9), not SQL WHERE.
