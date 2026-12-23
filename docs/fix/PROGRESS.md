# Progress

Resume from the first unchecked item. Gate = `scripts/verify.sh`.

## Spec read log (RESEARCH.md, 6413 lines, unchanged since 1a7ea66)

| Lines | Read on | Notes |
|---|---|---|
| 1-824 | 2026-12-15 | build spec v5, sections 1-8 |
| 825-2082 | 2026-12-15 | build spec v5, modules |
| 2083-3237 | 2026-12-15 | first analysis, audit and commit plan |
| 3238-4059 | 2026-12-15 | synthetic data, agent design, env vars |
| 4060-5222 | 2026-12-15 | second audit, RAG and image quality |
| 5223-6413 | 2026-12-15 | production series P00-P26, X1-X3, U1-U8 (newest, binding) |

Each range was read in full by a separate reader; the working notes and the 1580-row requirement
list are kept outside the repository history.

## Phase 0: understand

- [x] P0.1 `AUDIT.md`: every defect with severity and reproduction (`AUDIT.md`, findings at audit time)
- [x] P0.2 `TRACEABILITY.md`: every requirement marked against the code
- [x] P0.3 Ordered task list (this file)

## Done before this list

- [x] Approvals inbox calls the server; revoke is authorised; decided items are final (`8c0c544`)
- [x] M0 every package installs, type-checks and builds (`5440b9f`, `22ecc13`)
- [x] Environment is read only through validated settings modules (`174b1fc`)

## Phase 1: one command, Docker, no external keys

- [x] P1.1 One Zod env schema; boots with no third-party keys; "Not configured" per feature (defect 21) (`35874c5`, `80d9f39`)
- [x] P1.2 `.env.example` generated from the schema (Required / Auto-generated / Optional), `scripts/setup-env` (`35874c5`, `80d9f39`)
- [x] P1.3 `PgVectorStore` behind `VectorStore`, default `pgvector`; no direct Pinecone client calls; shared contract test (`35874c5`, `80d9f39`)
- [ ] P1.4 LLM and embeddings: OpenAI-compatible base URL; deterministic fake that production refuses
- [ ] P1.5 Dockerfiles, development and production (defect 18)
- [x] P1.6 Compose: Postgres+pgvector, Neo4j+GDS, object storage, ledger and its database, Inngest, 3 Python services, server, client; health checks, order, migrations (defects 19, 20) (`290652d`)
- [x] P1.7 `AUTH_DEV_LOGIN` with one seeded account per role; refused in production (`35874c5`, `80d9f39`)
- [x] P1.8 `/api/health/ready` and `bun run check:keys` (`35874c5`, `80d9f39`)
- [x] P1.9 `scripts/dev/seed`: labelled synthetic data through the real ingestion path (`bun run dev:seed`, seen on the running stack)
- [ ] P1.10 `make up` / `scripts/dev-up.sh` from empty volumes, observed healthy

## Phase 2: test harness

- [ ] P2.1 Integration tests against the real containers
- [ ] P2.2 Route sweep: every route, every role, empty and seeded database
- [x] P2.3 Client/server contract test (passing); `as any` / `as never` on API paths still to review
- [ ] P2.4 Playwright end to end on the real stack
- [ ] P2.5 `pytest` per Python service
- [x] P2.6 `scripts/verify.sh`, run by CI, nothing hidden (defect 22) (`74e5577`; CI runs on `main` only, so it has not run there yet)

## Phase 3: backend fixes and no fakery

- [x] D01 `req.user` vs `req.session` (preferences, playbooks, memory, insider, evidence download) (`8a4c28a`)
- [x] D02 BigInt cannot be serialised (audit endpoints and every BigInt column) (`8a4c28a`)
- [x] D03 `/api/dlp/budget` 500; ledger reads 500 when the ledger is down (`317ccd8`, `8a4c28a`)
- [x] D04 `/cases` crashes: `getVisibleCells is not a function` (the shared table used the previous library API; seen working in the browser)
- [x] D05 graph page calls `/api/graph/undefined/...` (params not awaited) (seen in the browser)
- [x] D06 sidebar `/graph` and `/audit` are 404 (sidebar links only existing pages; seen in the browser)
- [x] D07 People page shows invented people (`2cd8fd8`)
- [x] D08 new case shows invented officers, suspects, sections; `[object Object]`, `Invalid Date`
- [x] D09 map routes `incidents`, `jurisdictions` missing (`8a4c28a`, `2eff861`)
- [x] D10 tour covers every page; login inside app shell; no landing page; serif fallback font
- [x] D11 duplicated graph toolbar panels (seen in the browser)
- [x] D12 invented AI brief, citations and mock inspector data (`14470b0`, `2cd8fd8`)
- [x] D13 ledger "verify" shows verified when the request failed (most dangerous) (`63327f6`, `317ccd8`)
- [x] D14 `/verify` has no submit logic
- [x] D15 evidence upload is not reachable from the UI
- [x] D16 `/cases/new` does not exist (`14470b0`)
- [x] D17 client calls missing routes (face-boxes, exif, citations, offsets, timeline, trails, geocode, people list, audit snapshot, chat stream) (contract test passes)
- [x] D22 CI hides Python failures (`74e5577`)
- [ ] P3.x Rule that stops sample data from re-entering runtime code
- [ ] P3.y Every further defect found in `AUDIT.md`, by severity

## Phase 4: real pipeline end to end

- [x] P4.1 case, upload, hash, store, anchor, OCR, NER (seen on the running stack 2026-12-16: a scanned page gave its text, a mobile number, a vehicle number and both people; image uploads no longer hang, `8b409ac`; OCR for images, `b593c56`. Hindi script is not covered by the reader)
- [x] P4.2 entity review, merge, unmerge, projection, analytics (all seen working; with three holdings confirmed by a supervisor, influence, communities and a possible link came out of the imported calls and matched them)
- [x] P4.3 CDR and bank import with a dry run that writes nothing (both imported from the case screen, `427e41d`; record counts unchanged after a preview)
- [x] P4.4 chat with citations that open the right page; says so when unsupported (seen with a live model: cited passage and file name, a two-page PDF opened on page 2, an unanswerable question said not found. Graph facts are not used in answers yet; long cases need an embedding provider)
- [x] P4.5 graph write proposed, approved, applied once, audited (seen with a live model: inspector asked in the case chat, the change waited through a server restart, a supervisor approved it, one row and one graph edge, a second approval wrote nothing, a rejection wrote nothing)
- [x] P4.6 face match with human decision
- [x] P4.7 access request, approval, watermarked view (seen: a search of another case found a file, the request went from the screen, a supervisor approved it, and the officer opened it as a watermarked page with one view counted; the two-approver path is covered by tests only, the sample data has no second officer who may approve)
- [x] P4.8 case team: add and remove investigators (a supervisor added an officer from the case page; the last owner cannot be removed, covered by tests)
- [x] P4.8 ledger verification; tampered row visibly fails (seen through the API: a changed stored file, ledger entry and audit row were each reported, and passed again once restored)

## Phase 5: gaps

- [ ] P5 every `missing` and `stub` row of `TRACEABILITY.md`, investigator value first

## Phase 6: frontend

- [x] P6.1 `DESIGN.md`, self-critiqued
- [ ] P6.2 tokens, fonts, shell, states, error pages
- [x] P6.3 landing page
- [ ] P6.4 link chart, money trail, pipeline view, merge review, charts, map (link chart done)
- [ ] P6.5 all screens; screenshots at 1440/1024/390, light and dark, inspected

## Phase 7: verification and handoff

- [ ] P7.1 fresh clone, one command, gate green
- [ ] P7.2 click through every screen as every role, seeded and empty
- [ ] P7.3 leftovers sweep
- [x] P7.4 `HANDOFF.md`, `README.md`, `docs/STATUS.md`
