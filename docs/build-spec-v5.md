# AI-Powered Criminal Network Analysis System — Build Spec (v5)

> Companion document to `schema.dbml` (Postgres + Prisma, Cloudflare R2 for files,
> **Pinecone** for vector search **[v4]**). This version formally integrates
> **cryptographic hash-chain** and **Cybersecurity** as core architectural layers — not bolt-ons —
> since that is the official SIH26189 theme (Ministry of Home Affairs). Everything
> from v1 is preserved; v2/v3/v4 sections are marked **[v2]**/**[v3]**/**[v4]**.
>
> **[v3]** Replaced the placeholder JWT (`jose`) auth sketch in §6 with a concrete
> **Better Auth** + **Google Workspace SSO** onboarding flow for the three roles —
> invite-only, no self-service sign-up.
>
> **[v4]** Replaces **pgvector** with **Pinecone** as the vector database for both
> face embeddings (Module G) and case-narrative embeddings (semantic search / NL-query
> RAG context). Postgres drops the `vector` extension entirely and goes back to being a
> plain relational + `jsonb` database; §8 is rewritten around Pinecone, and the
> `FaceEmbedding`/`CaseNarrativeEmbedding` tables in `schema.dbml` lose their
> `embeddingVector` columns (see the schema’s own v4→v5 changelog). v4 edits are
> marked **[v4]**.
>
> **[v5]** Closes five implementation gaps that fell out of a review of §9’s repository
> tree — each one is something another file *implicitly* depended on but that was never
> actually defined as a file itself: (1) no `PrismaClient` singleton, so
> `repositories/base.repository.ts` and `auth/better-auth.config.ts`’s Prisma adapter had
> no shared place to get a client from; (2) `Inngest` functions were listed but the HTTP
> endpoint that actually lets Inngest invoke them was never mounted; (3) no global Express
> error-handling middleware, only the per-controller `async-handler.ts` wrapper; (4) no
> health-check endpoint for an 8-plus-container Docker Compose stack to depend on; (5) no
> Next.js route-level auth gating, so `web/`’s protected pages relied entirely on
> client-side data-fetch failures rather than actually blocking navigation. None of these
> change any architectural decision from v4 — they fill in load-bearing files that earlier
> versions referenced but never specified. New/changed lines are marked **[v5]**. See §13.

---

## 1. What this system is

A link-analysis / criminal-intelligence platform (same category as IBM i2 Analyst’s
Notebook, Palantir Gotham, Cognyte NEXYTE — our closest direct competitor) that:

1. Ingests multi-source case data — FIR text/scans, CDRs, bank statements,
   surveillance reports, social media, photos.
2. Extracts structured entities & relationships from unstructured text (NER(Named Entity Recognition) + RE(Relation Extraction)).
3. Resolves entities across sources despite aliases/typos/partial data
   (fuzzy + phonetic matching, and face-embedding matching for photos).
4. Builds a knowledge graph (Neo4j) of people, phones, vehicles, accounts, cases.
5. Runs graph analytics (centrality, community detection, link prediction,
   anomaly detection) and geospatial crime-zone risk scoring.
6. Surfaces all of it in an investigator dashboard with explainability,
   RBAC, and an immutable, cryptographic hash-chain-anchored audit trail. **[v2]**
7. **[v2]** Anchors evidence integrity and cross-agency data-sharing on a permissioned
   cryptographic hash-chain, and enforces a zero-trust security perimeter around every data source and
   every investigator action.

It’s a **retrospective analysis system over accumulated case data**, not a
real-time streaming system. Every AI-produced suggestion (entity match, face
match, flagged anomaly) requires human confirmation before it’s written into
the graph — nothing auto-merges. **[v2]** The same principle now extends to trust: nothing
is treated as tamper-proof because the app says so — it’s tamper-*evident* because a hash
of it lives on a ledger the app doesn’t control alone.

---

## 2. System Architecture **[v2 — revised, v4 — face-match now queries Pinecone]**

```
[FIRs] [CDRs] [Bank Records] [Surveillance] [Social Media] [Criminal DB] [Photos]
        │            │             │              │             │           │
        └────────────┴─────────────┴──────────────┴──────────────┴───────────┘
                                    ▼
        Zero-Trust Ingestion Gateway (mTLS, per-source API keys/short-lived tokens)
                                    ▼
        Ingestion & Normalization Layer (Express routes → Inngest functions)
                                    ▼
        OCR (scanned docs) → NLP Engine (NER + Relation Extraction)
                                    │
                                    ├──────────────► Face-Recognition Microservice
                                    │                (detect + embed → Pinecone
                                    │                 `face-embeddings` index match
                                    │                 → confirm, or FIR-inferred name) [v4]
                                    ▼
        PII Redaction / Privacy-Preserving Layer
        (anonymize entities incidental to the investigation)
                                    ▼
        Entity Resolution (fuzzy + phonetic dedupe/alias merge,
                    confidence-scored candidate matching)
                                    ▼
   Evidence Hash ──► Ledger Service ──► Permissioned cryptographic hash-chain (Hyperledger Fabric)
   (chain of custody, tamper-evident anchor)     ⇄     Smart Contract Access Gate
                                    │                  (warrant-gated release for the
                                    ▼                   most sensitive record types)
                Knowledge Graph (Neo4j) — nodes + confidence-scored edges
                                    ▼
   ┌──────────────────────────────────────────────────────────────────────┐
   │  Graph Analytics Engine                                             │
   │  • Centrality (key players)   • Community detection (gangs)         │
   │  • Link prediction (hidden ties)  • Anomaly detection (statistical) │
   │  • Source-reliability weighting (adversarial/poisoned-input defense)│
   └──────────────────────────────────────────────────────────────────────┘
                                    ▼
        Geospatial Risk Engine (H3 indexing → red/amber/green zone scores,
                    recomputed on schedule, cached in Postgres)
                                    ▼
        Investigator Dashboard (Next.js)
          — reagraph network view + Google Maps/deck.gl zone view
          + NL query (Pinecone `case-narratives` RAG) [v4] + explainability
          + case export + audit trail
                                    ▲
        Security & Governance Layer (RBAC — 3 roles, Google Workspace SSO +
        invite-only onboarding via Better Auth **[v3]**, field-level encryption,
        key management via Vault/HSM, insider-threat anomaly detection)
              — cross-cutting across every layer above. Every action is logged
                in the Postgres audit table AND periodically hash-anchored
                on-chain, so even a compromised database can’t rewrite history.

        Pinecone (external, managed) ⇄ two indexes: `face-embeddings` (512-d) and
        `case-narratives` (1536-d) — vectors only; Postgres stays the source of truth
        for every other field on the rows that own them. [v4]
```

**Why an LLM layer AND graph algorithms, not one or the other:** the LLM is a
*translation* layer (natural language → Cypher query) for retrieval. Graph
algorithms (centrality, community detection, link prediction, anomaly
detection) are computations over the whole graph structure that an LLM can’t
reliably perform — that’s the actual “intelligence,” and it stays explainable
in a way “the LLM said so” is not.

**[v2] Why cryptographic hash-chain sits where it does:** it is deliberately placed *after* entity
resolution and *before* the graph write, not wrapped around the whole pipeline. The
ledger’s job is narrow — anchor the integrity of *evidence* and *access decisions*, not
store or process criminal intelligence itself. Raw case data never touches the chain;
only hashes and access-control transactions do (see §3, Module I).

---

## 3. Core Modules

### Module A — Multi-Source Data Ingestion
Parsers for FIR text (PDF/scanned), CDR CSVs, bank statements, surveillance
text, social media JSON, criminal history records, and photos. Each parser
implements a shared contract (`parse(rawInput): NormalizedRecord`) so adding
a new source type doesn’t touch orchestration logic. Heavy/slow steps (OCR,
batch NER, face detection/embedding) run as **Inngest background functions**
so uploads don’t block the API. **[v2]** Every source connects through the
Zero-Trust Ingestion Gateway (Module F.1) before it reaches a parser.

### Module B — NLP Entity & Relationship Extraction
- **NER**: person names/aliases, phone numbers, vehicle plates (Indian format
  + fuzzy OCR correction), locations, organizations, weapons, dates/events.
- **Relation extraction**: “X called Y”, “X transferred money to Y”, “X seen
  at location Z with W”.
- Feeds both entity resolution (C.1) and face-based identity resolution (G)
  as their fallback signal.
- Indic-language NER (Hindi/regional) is a differentiator worth building if
  time allows.

### Module C — Entity Resolution & Knowledge Graph

**C.1 — Resolution logic** (don’t trust “Rahul” == “Mahul”, and don’t trust
the reverse either):
- Fuzzy full-text index (Neo4j `~` fuzzy operator or Elasticsearch).
- Phonetic matching — Soundex/Metaphone baseline, custom scheme for Indian
  names performs better.
- Secondary disambiguation signals: phone number, vehicle number, DOB,
  case/location overlap, face-embedding similarity (now a Pinecone query — §8 **[v4]**).
- **Never silently auto-correct.** Always return ranked candidates with
  confidence scores and require investigator confirmation
  (`EntityResolutionCandidate`, status `PENDING → CONFIRMED/REJECTED`).

**C.2 — Graph schema** (mirrors the relational tables in `schema.dbml`):
- Nodes: `Person` (with photo thumbnail + linked embeddings), `Phone`,
  `Vehicle`, `Location`, `BankAccount`, `Case`, `PoliceStation`.
- Edges: `Call`, `Transaction`, `CoOccurrence`, `FamilyOrAssociate`,
  `Ownership`, `Communication`, `PhysicalProximity` — each carries
  timestamp + source + confidence score. **[v2]** Confidence score now also
  factors in the source-reliability weight from Module F.5.

### Module D — Graph Analytics Engine
- **Centrality**: degree, betweenness, eigenvector, PageRank — key-player ID.
- **Community detection**: Louvain or Girvan–Newman — gang/cell clustering.
- **Link prediction**: common-neighbors, Jaccard, Adamic-Adar (or ML-based) —
  surfaces likely-but-unreported connections.
- **Anomaly detection** — statistical, not model-based: rolling z-score/IQR
  on transaction amount & frequency, sliding-window burst counts on
  communication volume, “new-edge-before-incident” temporal heuristics.
  This describes *behavior over time*, distinct from centrality/community
  which describe *structure*.
- **Temporal/timeline analysis**: how the network evolved.
- **Network resilience (stretch)**: simulate node removal → fragmentation.

### Module E — Investigator Dashboard
- Interactive graph (reagraph, WebGL) — zoom into a suspect, expand
  neighbors, filter by time/case, render `Person` nodes with face-crop
  thumbnails where available.
- **“Why is this flagged?” panel** on every AI-generated insight — source
  records + algorithm + score, e.g. “betweenness 0.82, based on 14 calls +
  3 shared-case co-occurrences” or “face match 91% cosine similarity
  (Pinecone `face-embeddings` index) **[v4]**.”
  Non-negotiable for anything police-facing.
- Natural-language query box (LLM → Cypher, with Pinecone `case-narratives`
  RAG context **[v4]**).
- Case-file export with embedded provenance (who queried what, when, what
  filters produced it, and the on-chain transaction ID anchoring that
  export **[v2]**).

### Module F — Security & Governance **[v2 — expanded, v3 — auth updated]**
Cross-cutting, not a bolt-on — implement early (see §10, Build Order).

**F.1 — Zero-Trust Ingestion Perimeter.** Every external data source (telecom API, bank
feed, social-media scraper, surveillance feed) is treated as untrusted by default:
mutual TLS on inbound connections, per-source API keys, short-lived JWTs with refresh
rather than long-lived credentials, and a reverse proxy (Traefik/Caddy) terminating and
verifying client certs in front of the ingestion routes. No source is trusted just
because it’s “internal.”

**F.2 — Privacy-Preserving Entity Resolution.** Many CDRs/financial records/social
media posts involve **innocent people** incidentally swept up in the data. Apply
k-anonymity or lightweight differential-privacy techniques to entities that resolve as
not-relevant-to-the-case before they’re written into the graph, so the system surfaces
criminal networks without needlessly exposing private citizens’ data. Strong
ethical/legal selling point for an MHA evaluator.

**F.3 — RBAC / ABAC.** See §6. Three roles at the app layer, escalated for the most
sensitive actions by a smart-contract warrant gate (Module I.5). **[v3]** Identity
(who is this person, really) is established via **Better Auth** + invite-only **Google
Workspace SSO** (§6); authorization (what are they allowed to do) stays entirely the
app’s own typed `RBAC_POLICY` matrix — the identity provider is never trusted to assert
a role on its own. **[v4]** The `INSPECTOR` role’s station-scoped `faceMatch` permission
is now enforced as a **Pinecone metadata filter** at query time (§8), not a Postgres
`WHERE` clause after the fact.

**F.4 — Insider-Threat & Usage Anomaly Detection.** The `AUDIT_LOGGER` role’s read
access to the audit log isn’t just for compliance review — a background job applies the
same statistical approach as Module D (rolling z-score on query volume/velocity) to
*investigator behavior itself*: e.g., flag a user suddenly querying an unusually large
number of unrelated suspects, or accessing face-match results far outside their assigned
station’s cases. This is the realistic threat model for a system like this: the person
most likely to misuse it is someone already authorized to use it.

**F.5 — Adversarial/Poisoned-Input Defense.** Criminal networks have a direct incentive
to feed the system bad data — fake CDR entries, spoofed social accounts, disinformation
— to mislead the graph. Every ingested record carries a source-reliability score (source
type, historical accuracy, corroboration count) that feeds into edge confidence (C.2) and
is surfaced in the “why flagged” panel (Module E), rather than any single unverified
source being able to unilaterally create or strengthen a link.

**F.6 — Key Management.** Field-level encryption keys (for PII), the Fabric MSP
private keys used to sign ledger transactions (Module I), the `BETTER_AUTH_SECRET` +
Google OAuth client secret used by the auth layer (§6) **[v3]**, and **[v4]** the
**Pinecone API key** are all managed by a dedicated key vault (HashiCorp Vault
self-hosted, or a cloud KMS) — never stored alongside application code or in plain
environment variables.

**F.7 — Secure Multi-Party Computation (future-scope).** Where the cryptographic hash-chain
consortium model (Module I.4) isn’t enough — e.g., computing a joint risk score across
bank + telecom + police data *without any party ever decrypting the others’ raw values*
— SMPC is the natural next step. Flagged as future-scope rather than MVP: it solves a
real problem but adds real implementation cost, and the permissioned-ledger consortium
already covers the core “prove a link exists without sharing raw data” need for a
hackathon-scale build.

**Additional standing controls:**
- Encryption at rest and in transit; field-level encryption specifically for PII (names,
  phone numbers, addresses, national ID numbers).
- Face embeddings treated as biometric PII — encrypted at rest, never exported in bulk,
  every match query audit-logged with user/timestamp/score. **[v4]** The vectors
  themselves live only in Pinecone (never in application logs or exports); Postgres and
  Pinecone are both covered by the same “no bulk export” rule.
- Immutable, append-only audit log tied to a user and timestamp on every query, graph
  expansion, face-match, and export — now hash-anchored on-chain (Module I.3).
- No bulk export without explicit, logged authorization.
- **[v3]** Short-lived, revocable Better Auth session tokens (issued via the `bearer`
  plugin) in place of hand-rolled JWTs, least-privilege scoped API access.

### Module G — Face Recognition & Photo-Based Identity Resolution **[v4 — pipeline step 2 rewritten around Pinecone]**

Goal: given an unlabeled face in a photo, answer “who is this?” — and if the
system doesn’t know, infer a candidate name from the same case’s FIR
narrative rather than guessing silently.

**Pipeline:**
1. Image ingested (Module A) → Inngest function calls the isolated
   **face-recognition microservice**, which detects faces and returns a
   512-d embedding + bounding box + detector confidence per face.
2. **[v4]** The embedding is written to Postgres first as a new `FaceEmbedding` row
   (`pineconeSyncedAt: NULL`), then a background function upserts the vector — plus
   filterable metadata (`personId`, `policeStationId`, `status`) — into the Pinecone
   **`face-embeddings`** index (cosine similarity, dimension 512), keyed by that row’s
   own `id`. A query against it (`index.query({ vector, topK: 5, filter: {...} })`)
   compares the new embedding against every existing one; for an `INSPECTOR`, the
   `policeStationId` metadata filter scopes the search to their own station directly
   inside the Pinecone query, rather than fetching unscoped results and filtering
   afterward. Full write-path and query details in §8.
3. **Above threshold** (tunable, ~0.62–0.70): surface a ranked candidate
   list — never an automatic merge. Investigator confirms; only then is the
   sighting attached to the `Person` and a new edge added with source image
   + confidence recorded.
4. **No match clears threshold**: create a new `Person` with
   `status: UNIDENTIFIED`. Re-read the same image’s linked FIR narrative
   (already NER-processed) for a nearby person mention/alias. If found,
   label the node with `identitySource: FIR_INFERRED` + confidence — always
   shown as *inferred, not confirmed*. Otherwise the node stays
   `Unidentified Person #<id>` until named manually.
5. Every face-match query and every confirm/reject is written to the
   immutable audit log — the most legally sensitive action type in the
   system, logged with the strictest granularity, and included in the daily
   on-chain audit anchor (Module I.3). **[v2]**

**[v2] Edge case worth calling out explicitly — conflicting identity claims.** Two FIRs
naming *different* people can still resolve to the *same* face embedding (same person
under two aliases), and this is exactly the scenario the threshold-match step (2) is
built to catch — it doesn’t need a separate model. What it *does* need is a clear
resolution UX: when a new face-match candidate crosses threshold against a `Person` who
already has a different confirmed name/FIR attached, don’t silently merge — surface both
FIRs side by side with the match score and let the investigator confirm a
merge/alias-link. This is the same “never auto-correct” rule as C.1, applied to faces.

Applies the exact same “never silently auto-correct, always show confidence,
require human confirmation” principle as C.1 — face recognition doesn’t get
an exemption from that rule; if anything, a stricter one.

### Module H — Geospatial Crime Zone Risk Mapping

- **Base layer**: Google Maps (`@vis.gl/react-google-maps`) with per-incident
  markers (case ID, FIR number, date, offense type), click-through to case
  detail/graph view.
- **Zone layer**: crime locations bucketed into an **H3 hex grid** (`h3-js`,
  resolution ~8–9). Each hex gets a severity-weighted, time-decayed risk
  score, normalized 0–1, banded **green (<0.33) / amber (0.33–0.66) /
  red (>0.66)**.
- **Rendering**: `deck.gl`’s `H3HexagonLayer`, composited onto the Google
  base map via `@deck.gl/google-maps`’s `GoogleMapsOverlay` — GPU-accelerated,
  and the banding maps directly to an interpretable risk level rather than
  a raw density heatmap.
- **Recomputation**: an Inngest cron function recomputes zone scores on a
  schedule (not per-request) and caches results in `CrimeZoneScore`.
- **Filters**: offense type, time window, jurisdiction — read-only, open to
  every role (geographic risk awareness isn’t case-sensitive the way
  individual case content is).

### Module I — cryptographic hash-chain & Trust Layer **[v2 — new]**

**I.1 — Why a *permissioned* cryptographic hash-chain, not a public one.** There’s no need for public
consensus, mining, or gas fees here — the participants (police, banks, telecom
providers, intelligence agencies) are known, vetted organizations, not anonymous
strangers. A permissioned ledger (**Hyperledger Fabric**) fits: each agency runs its own
peer node under its own MSP (membership service provider) identity, joined to a shared
channel, with no public token economy to manage. This is the honest reason cryptographic hash-chain
belongs in this project — not because it’s trendy, but because “multiple
semi-trusting organizations need a shared source of truth” is exactly the problem Fabric
was designed for.

**I.2 — Chain of custody / evidence hash-anchoring.** Every ingested evidence file
(FIR scan, CDR export, bank statement, surveillance recording) is SHA-256 hashed at
ingestion. The hash — never the file itself — is submitted to the `EvidenceLedgerContract`
chaincode and anchored on-chain with a timestamp and source agency ID. Any later
modification to the stored file is detectable by re-hashing and comparing to the
on-chain value. This directly supports courtroom admissibility of digital evidence.

**I.3 — Immutable audit trail anchoring.** The Postgres `AuditLog` table remains the
day-to-day queryable audit store (fast reads for the dashboard), but a scheduled job
hashes each day’s audit entries in batch and anchors that hash on-chain. This makes the
audit log itself tamper-evident: even a compromised database admin can’t quietly rewrite
history without the daily hash failing to match.

**I.4 — Cross-agency data-sharing consortium.** Model police, banks, telecom providers,
and intelligence agencies as **separate Fabric organizations on a shared channel**
(`PoliceOrg`, `BankOrg`, `TelecomOrg`, `IntelOrg`). Instead of one agency handing raw
records to another, each agency submits a hash/proof that a record exists (e.g., “this
phone number appears in one of our CDRs”) so the system can confirm a cross-source link
without any agency ever seeing another’s raw dataset. This is the load-bearing cryptographic hash-chain
feature for the “cryptographic hash-chain & Cybersecurity” theme — it’s solving actual data-sharing
distrust between real institutions, not just logging hashes for show.

**I.5 — Smart-contract-gated access.** The most sensitive record types (bulk financial
transaction access, cross-station face-match escalation) require a digitally signed
judicial-warrant hash to be recorded via the `GrantWarrantAccess` chaincode function
before the app-level RBAC policy (§6) allows the escalated read. This encodes legal
authorization directly into the architecture, which is a strong, specific talking point
for an MHA problem statement.

**I.6 — Investigation timeline anchoring.** As the graph evolves, periodically anchor a
hash of the current graph state (or the diff since the last anchor) on-chain, producing a
verifiable version history — useful for proving what was known and when, without
publishing the graph contents itself.

**I.7 — `ledger-service` microservice.** Interacts with the Fabric network via the
Fabric Gateway SDK (`@hyperledger/fabric-gateway`), following the exact same isolation
pattern already used for `ner-service` and `face-recognition-service`: a narrow,
independently deployable service exposing `POST /anchor-hash`, `POST /verify-hash`, and
`POST /grant-access`, called from the main backend over REST. The core platform stays
TypeScript end-to-end; ledger interaction is offloaded to one typed, containerized
service — consistent with the rest of the system’s architecture, not a special case.

**[v2] Important design boundary — cryptographic hash-chain immutability vs. data-protection
obligations.** Immutable ledgers and “right to correction/erasure” requirements are in
tension. This is resolved by never putting raw personal data on-chain — only hashes and
access-control transactions. If a record is later found to be wrong, the *database*
record is corrected/removed as normal; the old on-chain hash simply becomes historical
evidence that “this was the state as of that date,” which is exactly what a chain of
custody is supposed to preserve, not a liability.

---

## 4. Tech Stack **[v2 — expanded, v3 — auth row updated, v4 — vector search row replaced]**

| Layer | Choice | Notes |
|---|---|---|
| Backend API | Node.js + TypeScript, Express | `routes/ → controllers/ → services/`, plus DRY primitives in §5 |
| Validation & type bridge | Zod → `@asteasolutions/zod-to-openapi` → `openapi-typescript` + `openapi-fetch` | One schema drives validation, TS types, and the frontend’s generated client (§5) |
| Background jobs | Inngest | Durable, retryable, visual run log; no Redis to operate. Used for OCR/NER/face-embedding batches, **[v4]** Pinecone upsert-with-retry, scheduled zone-score recompute, and daily audit-log anchoring |
| OCR | Tesseract.js | Pure JS, no Python needed |
| NLP / NER / RE | `wink-nlp`/`compromise` for shallow English; Python + spaCy/transformers microservice for real accuracy (esp. Indic NER) | Isolated FastAPI service, called over REST |
| Face detection & recognition | Isolated Python + FastAPI microservice, InsightFace (ArcFace, 512-d embeddings) | Same isolation pattern as NER — CCTV/FIR photo quality needs a real model |
| LLM layer (NL query, name inference) | LangChain.js / Vercel AI SDK → Ollama locally, Claude/GPT API as fallback | Orchestration stays in TS |
| Entity resolution | `fuzzball.js` / `fastest-levenshtein` + custom phonetic matching | Fully doable in TS |
| **[v4] Vector search (semantic + face)** | **Pinecone** (managed vector DB), `@pinecone-database/pinecone` SDK | Two indexes — `face-embeddings` (512-d, cosine) and `case-narratives` (1536-d, cosine); replaces pgvector entirely (§8) |
| Graph database | Neo4j + `neo4j-driver` | Server-side Graph Data Science library |
| Graph analytics | Neo4j GDS via Cypher | PageRank/Louvain/betweenness/link prediction |
| Anomaly detection (criminal + security) | Statistical/rule-based in TS (rolling z-score, IQR, burst counts) | Same technique reused for graph anomalies (Module D) and insider-threat detection (Module F.4) — no separate ML training/versioning lifecycle needed |
| Graph visualization | reagraph (WebGL) default; Sigma.js + Graphology fallback for very large graphs | |
| Map & geospatial | `@vis.gl/react-google-maps` + deck.gl (`GoogleMapsOverlay`, `H3HexagonLayer`) + `h3-js` | |
| **[v2] cryptographic hash-chain ledger** | **Hyperledger Fabric** (permissioned) | Multi-org channel: `PoliceOrg`, `BankOrg`, `TelecomOrg`, `IntelOrg`; local test network via `network/docker-compose-fabric.yaml` |
| **[v2] Chaincode (smart contracts)** | `fabric-contract-api` + `fabric-shim` (Node.js/TypeScript chaincode) | `EvidenceLedgerContract`: `AnchorEvidenceHash`, `VerifyEvidenceHash`, `LogAuditAnchor`, `GrantWarrantAccess` |
| **[v2] Ledger client** | `ledger-service` — isolated Node.js microservice, `@hyperledger/fabric-gateway` SDK | Same isolation pattern as `ner-service`/`face-recognition-service` (Module I.7) |
| **[v2] Key management** | HashiCorp Vault (self-hosted) or cloud KMS | Manages Fabric MSP private keys, field-level PII encryption keys, Better Auth/Google OAuth secrets, and **[v4]** the Pinecone API key (Module F.6) |
| **[v2] Zero-trust gateway** | mTLS via reverse proxy (Traefik/Caddy) in front of ingestion routes | Per-source client certs for CDR/bank/telecom ingestion endpoints (Module F.1) |
| **[v2] Privacy-preserving layer** | Custom k-anonymity/differential-privacy utilities (TS) | Applied to non-case-relevant entities before graph write (Module F.2) |
| **[v3] Auth & identity** | **Better Auth** (TypeScript auth framework), Prisma adapter, `bearer` + `admin` plugins | Mounted directly on the Express backend — no separate auth service/database |
| **[v3] SSO provider** | Google OAuth 2.0 via Better Auth’s Google provider, Workspace-domain-restricted (`hd` param) | Identity only — never used to assert role/authorization (§6) |
| Frontend | Next.js + React + TypeScript + shadcn/ui + Recharts/D3 | |
| Data fetching | TanStack Query via the resource-hook factory (§5) | |
| Database | PostgreSQL + Prisma | See `schema.dbml`. **[v4]** No `pgvector` extension needed anymore — embeddings live in Pinecone; Postgres is back to plain relational + `jsonb` |
| File storage | Cloudflare R2 (S3-compatible object storage) | PDFs/images/scans never stored as DB blobs — see §11 |
| Auth & security | Better Auth (Google Workspace SSO, invite-only onboarding, §6) **[v3]** + typed `RBAC_POLICY` object (§6) via Express middleware, field-level encryption (`crypto`) | |
| Deployment | Docker Compose (backend, ner-service, face-recognition-service, ledger-service, Fabric peers/orderer, web, Neo4j, Postgres, Inngest Dev Server) | **[v4]** Pinecone is external/managed — no container for it; just `PINECONE_API_KEY`/`PINECONE_HOST` env vars sourced from Vault. Kubernetes manifests as future-scope only |

**Two isolated Python microservices, on purpose**: the strongest pretrained
multilingual/Indic NER models and the strongest face-recognition models
(ArcFace/InsightFace) are Python-ecosystem. Both are small FastAPI services
that do “input in → structured JSON out,” containerized, called from Express
like any other API. **[v2] `ledger-service` follows the identical pattern** in Node.js
instead of Python, since the Fabric Gateway SDK is native to that ecosystem. Core
platform stays TypeScript end-to-end; inference and ledger interaction are both
offloaded to narrow, typed, containerized services. **[v3]** Auth is the one exception
to “isolate it as its own service” — Better Auth is designed to be mounted in-process on
the app’s own backend, so it stays a library dependency of `backend/`, not a tenth
container. **[v4]** Pinecone is the other exception in the opposite direction — it’s not
isolated as *our* service at all, because it’s already someone else’s managed service;
`backend/` talks to it directly via the official SDK, the same way it talks to Cloudflare
R2.

**No tRPC, no monorepo tooling.** tRPC’s type-safety win only pays off inside
a linked-package monorepo, which adds tooling surface this project doesn’t
need. Zod → OpenAPI → `openapi-typescript` gets the same end-to-end type
safety while `backend` and `web` stay two fully independent, separately
deployable projects (own `package.json`, own `Dockerfile`). The cost of not
sharing a linked types package is one explicit script
(`scripts/generate-api-types.sh`) run when the API contract changes.

---

## 5. Type Safety & DRY Pattern

Single source of truth: a **Zod schema per resource**, defined once in the
backend.

```ts
// backend/src/validation/case.schema.ts
import { z } from "zod";

export const caseSchema = z.object({
  id: z.string().uuid(),
  firNumber: z.string(),
  policeStationId: z.string().uuid(),
  offenseType: z.string(),
  narrative: z.string(),
  location: z.object({ lat: z.number(), lng: z.number() }),
  createdAt: z.string().datetime(),
});

export type Case = z.infer<typeof caseSchema>;  // TS type, zero duplication
// Also: used for Express request validation, and registered in
// backend/src/openapi/registry.ts → emitted as openapi.json
```

`openapi-typescript` turns the emitted `openapi.json` into a typed
`web/lib/api/generated-types.ts`; `openapi-fetch` gives a fully typed client
from it. Run via `scripts/generate-api-types.sh` — an explicit codegen step,
not a live package link.

**Backend DRY primitives:**
- **[v5]** `db/prisma.client.ts` — the single `PrismaClient` instance
  (`new PrismaClient()`, instantiated once and exported), with the standard
  “reuse across hot-reloads in dev” guard (stash it on `globalThis` in
  non-production so `tsx watch`/`ts-node-dev` doesn’t spin up a fresh client —
  and a fresh connection pool — on every file save). Everything that touches
  Postgres imports *this* client rather than constructing its own:
  `repositories/base.repository.ts` for ordinary CRUD, and
  `auth/better-auth.config.ts`’s Prisma adapter (§6.1) for auth tables. One
  client, one connection pool, one place a query-logging hook or a
  `$extends` call would go.
- `repositories/base.repository.ts` — generic `BaseRepository<T>` wrapping
  Prisma CRUD + pagination, extended per-entity only where needed.
- `controllers/crud-controller.factory.ts` — generic
  `createCrudController<T>(repository, schema)` for straightforward
  resources; bespoke controllers (graph, face-match, NL query, ledger) stay
  hand-written.
- `common/async-handler.ts` — one `try/catch` + error-shape wrapper for
  every controller.
- `auth/rbac.policy.ts` — the single typed capability matrix (§6), consumed
  by backend middleware and exposed via `/me/permissions` for the frontend.

**Frontend DRY primitives:**
- `lib/api/hooks/create-resource-hooks.ts` — factory generating a matched
  `useX()` / `useXList()` / `useCreateX()` / `useUpdateX()` set from one
  typed API path.
- `lib/permissions.ts` — reads the same policy shape as the backend to drive
  `<CanAccess resource="..." action="...">` gating, instead of scattered
  `if (role === "ADMIN")` checks.

---

## 6. Authentication & RBAC — Better Auth + Google SSO, Three Roles **[v3 — rewritten]**

### 6.1 — Why Better Auth instead of hand-rolled JWT

The v2 sketch used raw `jose` + hand-written JWT issuance/verification. That’s more
moving parts than this system actually needs, and every hand-rolled piece (refresh
rotation, revocation, session fixation, token replay) is a place a government-facing
tool can quietly get security wrong. **Better Auth** (`better-auth` npm package) is a
TypeScript-native auth framework that owns all of that: session issuance, rotation,
revocation, and OAuth provider handling, via a Prisma adapter pointed at the same
Postgres instance the rest of the app already uses — no separate auth database or
service to run in Docker Compose. **[v5]** Concretely, `better-auth.config.ts` imports
the same shared client from `db/prisma.client.ts` (§5) that every repository uses —
`prismaAdapter(prisma, { provider: "postgresql" })` — rather than constructing a second
`PrismaClient`, so auth queries and app queries share one connection pool instead of two
silently competing for Postgres connections.

### 6.2 — Sign-in method: Google Workspace SSO only, no passwords

Every real user of this system is an already-vetted government employee (an inspector,
a station admin, an audit officer) — there is no “public” user to onboard. So:

- **No email/password sign-up at all.** Password reset flows, “is this a strong
  password” checks, and credential-stuffing surface area are eliminated by not building
  password auth in the first place, rather than building it and then trying to secure it.
- **Google OAuth is the only sign-in method**, via Better Auth’s built-in Google
  provider (`socialProviders.google` in `better-auth.config.ts`).
- **Workspace-domain restriction**: the Google provider is configured with the `hd`
  (hosted domain) parameter set to `ALLOWED_GOOGLE_WORKSPACE_DOMAIN` (a Zod-validated
  entry in `env.ts`) — the deploying agency’s own Google Workspace domain in a real
  deployment. Anyone outside that Workspace can’t complete the OAuth consent screen for
  this app at all in production. (For the hackathon demo, this is a normal Google
  account gated only by the invite allowlist below, since a real departmental Workspace
  isn’t available to demo against.)
- **Minimal scope**: only the `email` and `profile` OAuth scopes are requested — no
  Gmail, Drive, or Calendar access. The app only needs Google to answer “who is this
  person,” never to act on their Google account.

### 6.3 — Invite-only onboarding: authorization stays inside the app, not Google

Domain restriction alone isn’t the access-control boundary — plenty of people share a
Workspace domain who shouldn’t get an `ADMIN` account. The actual control is invite-only
provisioning:

1. An `ADMIN` creates an `InvitedUser` row ahead of time — `email`, intended `role`
   (`INSPECTOR` / `ADMIN` / `AUDIT_LOGGER`), `policeStationId` (for `INSPECTOR`),
   `status: PENDING`.
2. Better Auth’s `databaseHooks.user.create.before` hook runs on every first-time
   Google sign-in and checks the incoming email against `InvitedUser`:
   - **Match, status `PENDING`** → allow the account to be created; copy `role` and
     `policeStationId` onto Better Auth’s own `user` record via its `additionalFields`
     config; flip `InvitedUser.status` to `ACTIVE`.
   - **No match** → the hook throws, Better Auth rejects the sign-in, and the person
     sees “your account hasn’t been provisioned — contact your station admin.” No
     `user` row is ever created for that email.
3. The net effect: Google OAuth only ever proves *identity* — this Google account
   belongs to this person. It never gets to decide *authorization*. That decision lives
   entirely in `InvitedUser`, a table only an `ADMIN` can write to.

`role` and `policeStationId` live as **`additionalFields` directly on Better Auth’s own
`user` table** (via the Prisma adapter) rather than a second parallel profile table —
one row per person, one place role changes get made.

### 6.4 — Sessions, revocation, and account lifecycle

- Better Auth’s **`bearer` plugin** issues a short-lived, rotating session token on
  sign-in, sent by the Next.js frontend as `Authorization: Bearer <token>` on every API
  call — the same “short-lived, least-privilege credential” property the old JWT sketch
  was going for, but Better Auth owns issuance, rotation, and revocation instead of
  hand-written `jose` code.
- Revoking a compromised or offboarded user’s access is one call
  (`auth.api.revokeSession` / `revokeUserSessions`), immediately invalidating every
  active session for that account, rather than waiting out a token’s natural expiry.
- Better Auth’s **`admin` plugin** handles account lifecycle — disabling (`banUser`) an
  offboarded or suspended officer’s account revokes their sessions immediately, which
  matters more here than in a typical consumer app: someone transferred out of a
  station or under investigation themselves shouldn’t retain live API access for the
  length of a token’s lifetime.

### 6.5 — Three roles (unchanged capability matrix)

| Role | Scope |
|---|---|
| `INSPECTOR` | Read all cases across all police stations. Write only to cases at their own assigned station. |
| `ADMIN` | Full read + write across all stations/cases, plus user/role management, station management, system config. |
| `AUDIT_LOGGER` | Read-only across all cases + full read on the audit log. No write access anywhere, not even confirmations. |

Single typed capability object — drives both backend enforcement and
frontend UI gating (this part is exactly as in v2; only *where the role comes from*
changed in v3, not the policy shape itself):

```ts
// backend/src/auth/rbac.policy.ts
export const Role = { INSPECTOR: "INSPECTOR", ADMIN: "ADMIN", AUDIT_LOGGER: "AUDIT_LOGGER" } as const;
export type Role = (typeof Role)[keyof typeof Role];

export type Action = "read" | "write";
export type Resource =
  | "case" | "person" | "graph" | "map" | "faceMatch"
  | "entityResolution" | "caseExport" | "auditLog" | "userManagement" | "policeStation";

// `scoped` = own police station only; `all` = every station.
export const RBAC_POLICY: Record<Role, Partial<Record<Resource, ("scoped" | "all")[]>>> = {
  INSPECTOR: {
    case: ["all"], person: ["all"], graph: ["all"], map: ["all"],
    faceMatch: ["scoped"], entityResolution: ["scoped"], caseExport: ["scoped"],
  },
  ADMIN: {
    case: ["all"], person: ["all"], graph: ["all"], map: ["all"],
    faceMatch: ["all"], entityResolution: ["all"], caseExport: ["all"],
    auditLog: ["all"], userManagement: ["all"], policeStation: ["all"],
  },
  AUDIT_LOGGER: {
    case: ["all"], person: ["all"], graph: ["all"], map: ["all"], auditLog: ["all"],
  },
};
```

**Enforcement mechanics:**
- `auth/rbac.middleware.ts` — `requirePermission(resource, action)` factory; adding a
  new protected route is one line. **[v3]** Reads `role` from `session.user.role`,
  attached to the request by Better Auth’s Express middleware, instead of decoding a
  JWT payload.
- `auth/station-scope.middleware.ts` — auto-injects
  `WHERE policeStationId = :userStationId` into `INSPECTOR` write
  operations via a reusable `withStationScope(role, userId, baseWhere)`
  helper; reads stay unscoped. **[v4]** For `faceMatch` specifically, the equivalent
  scoping is applied as a Pinecone metadata filter instead of a SQL `WHERE` clause —
  see §8.
- `audit/audit.middleware.ts` — attached globally, auto-logs every mutating
  request and every sensitive read (face-match queries, case exports,
  audit-log reads themselves) so nothing is left unaudited by omission.

**[v2] Smart-contract escalation gate.** The table above is the *app-level* policy and
covers everyday operation. For the narrow set of actions that should require legal
authorization — an `INSPECTOR` escalating `faceMatch`/`entityResolution` from `scoped` to
effectively cross-station for one specific case, or any bulk financial-record pull —
`rbac.middleware.ts` additionally calls `ledger-service`’s `/verify-warrant` endpoint,
which checks that a `GrantWarrantAccess` transaction (Module I.5) exists on-chain for that
case ID. No warrant transaction, no escalation — regardless of what the app-level role
would otherwise allow. This puts legal authorization outside the application’s own
database, where a compromised app server can’t forge it. **[v3]** This is deliberately a
*second*, independent gate from Better Auth: Better Auth answers “who is this and what’s
their base role”; the on-chain check answers “is there a judicial warrant for this
specific escalated action.” Neither is allowed to substitute for the other.

**Additional controls:**
- Encryption at rest and in transit; field-level encryption specifically
  for PII (names, phone numbers, addresses, national ID numbers).
- Face embeddings treated as biometric PII — encrypted at rest, never
  exported in bulk, every match query audit-logged with user/timestamp/score.
- Immutable, append-only audit log tied to a user and timestamp on every
  query, graph expansion, face-match, and export.
- No bulk export without explicit, logged authorization.
- **[v3]** Short-lived, revocable Better Auth session tokens (`bearer` plugin),
  least-privilege scoped API access.
- `AUDIT_LOGGER` exists as its own role specifically because insider misuse
  by an already-authorized user is the realistic risk this system needs to
  guard against — not just external attack.

---

## 7. Data Strategy (synthetic data — no real police data)

- **Names/addresses/phones**: `@faker-js/faker`, `en_IN` locale.
- **Vehicle numbers**: generator matching `XX-00-XX-0000`.
- **CDR-style call logs / transactions**: script-generated, driven by a
  network topology chosen up front (borrow *structural* patterns — not
  content — from an academic SNA reference dataset, e.g. Caviar-style
  hierarchies/brokers, so hierarchy and peripheral members look realistic).
- **FIR-style narrative text**: LLM-prompted short fictional narratives
  following a public FIR template structure.
- **Crime location points**: synthetic lat/lng clusters around a few chosen
  city zones with deliberately uneven density, so the H3 red/amber/green
  view has something interesting to show.
- **[v2] Ledger demo data**: for the demo, seed 3–4 synthetic “agencies” as
  separate Fabric MSP identities and script a few `AnchorEvidenceHash` and
  `GrantWarrantAccess` transactions so the on-chain explorer view has a
  believable multi-agency history to show judges, not just one org talking
  to itself.
- **[v3] Auth demo data**: seed a handful of `InvitedUser` rows (one `ADMIN`, a few
  `INSPECTOR`s across 2–3 synthetic police stations, one `AUDIT_LOGGER`) using demo
  Google accounts, so the invite-only flow can actually be demonstrated end-to-end
  rather than asserted in a slide.
- **[v4] Vector demo data**: when seeding synthetic faces and FIR narratives, run them
  through the real embedding pipeline and actually upsert into the two Pinecone indexes
  (rather than stubbing `pineconeSyncedAt` as pre-filled) — the “same face, two FIRs,
  two different names” demo scenario (§Module G) only works live if the seeded vectors
  are genuinely queryable in Pinecone, not just present in Postgres.
- **Fingerprints**: out of scope — don’t fake biometric fingerprint data;
  describe as a future NAFIS integration point if asked.

**Face data — stricter category even when synthetic:**
- Use AI-generated synthetic faces (StyleGAN-style “this person does not
  exist” generators) — no real individual’s likeness in the dataset.
- If a public face dataset (e.g. LFW) is used to sanity-check the pipeline
  during development, keep it out of anything actually demoed or shipped,
  and never present it as real data.
- Document the sourcing strategy in `docs/ethics-privacy-governance.md`.

---

## 8. Vector Search — Pinecone **[v4 — replaces pgvector entirely]**

### 8.1 — Two indexes, not one

Face embeddings (Module G) and case-narrative embeddings (semantic search / NL-to-Cypher
RAG context) now live in **Pinecone** instead of pgvector. Pinecone indexes are
fixed-dimension, and these two embedding types don’t share a dimension, so they get two
separate indexes:

| Index | Dimension | Metric | Backing Postgres table |
|---|---|---|---|
| `face-embeddings` | 512 | cosine | `FaceEmbedding` |
| `case-narratives` | 1536 | cosine | `CaseNarrativeEmbedding` |

### 8.2 — Why Pinecone over pgvector for this system specifically

- **Query load isolation.** Face-match and semantic-search query volume is genuinely
  unpredictable at national scale — a burst of face-match queries no longer competes
  with the same Postgres connection pool that’s handling case writes and audit-log
  inserts, because it isn’t going through Postgres at all.
- **Native metadata filtering solves the RBAC-scoping problem directly.** An
  `INSPECTOR`’s `faceMatch` permission is `scoped` (own station only, §6). With
  Pinecone, that’s `index.query({ vector, filter: { policeStationId: { $eq:
  userStationId } }, topK: 5 })` — the scoping happens *inside* the vector search
  itself, not as a second pass filtering already-fetched results.
- **One less extension/version to operate.** Postgres drops the `pgvector` extension
  entirely and goes back to being a plain relational + `jsonb` database — no index-type
  tuning (ivfflat vs. hnsw), no recall/build-time tradeoffs to manage ourselves.

### 8.3 — Postgres stays the source of truth for everything except the raw vector

`FaceEmbedding` and `CaseNarrativeEmbedding` rows keep **all** their existing metadata —
`personId`, `suspectId`, `evidenceFileId`, `confidence`, `status`, `caseId`, etc. The
row’s own `id` (uuid) **is** the Pinecone vector id — there is no separate mapping table
or extra id column to keep in sync (see `schema.dbml`’s v4→v5 changelog for the exact
column-level diff, including the new denormalized `FaceEmbedding.policeStationId` that
makes the RBAC filter above possible without a join Pinecone can’t perform).

### 8.4 — Write path (why `pineconeSyncedAt` exists)

Postgres and Pinecone are two independently-written systems, so “insert row, then upsert
vector” isn’t atomic. The write path is deliberately Postgres-first:

1. Insert the `FaceEmbedding` / `CaseNarrativeEmbedding` row in Postgres first — this is
   the durable, queryable record. `pineconeSyncedAt` starts `NULL`.
2. An Inngest background function (`pinecone-upsert.ts`) upserts the vector plus
   filterable metadata to the relevant Pinecone index, keyed by the row’s own `id`, and
   retries with backoff on failure — Inngest’s durability means this isn’t a
   fire-and-forget call.
3. On successful upsert, the function stamps `pineconeSyncedAt`.

A row that exists in Postgres with `pineconeSyncedAt IS NULL` is a legitimate,
visible-in-the-UI-as-“processing” state (surfaced honestly rather than hidden — e.g. “face
match pending” in the dashboard). A vector that’s queryable in Pinecone but missing from
Postgres should never happen, since Pinecone is never written to first.

### 8.5 — Delete path

Deleting or rejecting a `FaceEmbedding` (or any hard-delete case) issues a Pinecone
`delete(id)` call for the same `id`, handled by `vector-search/pinecone-client.service.ts`
as part of the same service method — never left to the caller to remember separately.

### 8.6 — Example queries

**Face-match (Module G, pipeline step 2), RBAC-scoped:**
```ts
// backend/src/vector-search/face-vector.service.ts
const results = await pineconeFaceIndex.query({
  vector: queryEmbedding,          // 512-d, from face-recognition-service
  topK: 5,
  filter: userRole === "INSPECTOR"
    ? { policeStationId: { $eq: userStationId } }   // RBAC scoping happens here
    : undefined,                                    // ADMIN/AUDIT_LOGGER: unscoped
  includeMetadata: true,
});
// results.matches[].id === FaceEmbedding.id in Postgres — join back for the full row
```

**Semantic search over case narratives (NL-query RAG context / “similar MO”):**
```ts
// backend/src/vector-search/narrative-vector.service.ts
const results = await pineconeNarrativeIndex.query({
  vector: queryTextEmbedding,      // 1536-d
  topK: 8,
  filter: { caseId: { $eq: targetCaseId } }, // optional scoping, e.g. within related cases
  includeMetadata: true,
});
```

### 8.7 — Future-scope: namespaces for multi-state deployment

If this expands beyond a single deployment (e.g. multiple states/UTs sharing the
platform), Pinecone **namespaces** — one per state, within the same two indexes — are
the natural next step for hard tenant isolation beyond metadata filtering. Not needed at
hackathon/single-deployment scope, so it stays a documented future-scope item rather than
built now.

---

## 9. Repository Structure **[v2 — updated, v3 — auth folder updated, v4 — vector-search folder added]**

No monorepo tooling — `backend/`, `web/`, `ner-service/`,
`face-recognition-service/`, and now `ledger-service/` are each independently
installable, buildable, and deployable, with their own `package.json`/`requirements.txt`
and `Dockerfile`. Wired together only at runtime via `docker-compose.yml` and the
generated OpenAPI client.

*(Full Prisma schema and directory tree omitted here — see the schema embedded in the original spec document.)*

---

## 10. Build Order **[v2 — renumbered, v3 — Better Auth step swapped in, v4 — Pinecone provisioning added]**

1. **Foundations**: Postgres + Prisma from `schema.dbml`, `Role`/`PoliceStation`/
   `User` tables, **[v5]** the `db/prisma.client.ts` singleton (§5, §13.1) created before
   anything else touches Postgres, Better Auth (pointed at that same client via its
   Prisma adapter, Google provider with `hd` domain restriction, the
   `invite-only.hook.ts` gate, `bearer` + `admin` plugins) **[v3]**, and the RBAC
   capability matrix (§6) — build this first, not last; it’s much harder to retrofit
   than to design in. Also mount `common/error-handler.middleware.ts` and
   `routes/health.routes.ts` in `app.ts` now **[v5]**, while the app skeleton is still
   small, rather than bolting a global error handler onto a codebase full of
   already-inconsistent error shapes later. Also stand up a dev Vault instance
   (Module F.6) now, since the ledger step, Better Auth, and **[v4]** Pinecone all need
   somewhere to keep secrets (`BETTER_AUTH_SECRET`, Google OAuth client secret, Fabric
   MSP keys, `PINECONE_API_KEY`).
2. **[v4]** **Provision the two Pinecone indexes** (`scripts/provision-pinecone-indexes.ts`
   — `face-embeddings` at 512-d cosine, `case-narratives` at 1536-d cosine) right after
   foundations, since Modules G (step 6 below) and the NL-query RAG layer (step 10) both
   depend on the indexes existing before their first upsert.
3. **[v2] cryptographic hash-chain network & ledger service**: bring up a Fabric test network
   (`network/docker-compose-fabric.yaml` — a single-host, multi-org dev topology is
   enough for a demo), deploy the `EvidenceLedgerContract` chaincode, and stand up
   `ledger-service` wrapping the Fabric Gateway SDK with working
   `anchor-hash` / `verify-hash` / `grant-access` endpoints, tested in isolation before
   anything else calls them.
4. **Graph store**: Neo4j + `neo4j-driver`, graph schema (§3, C.2), TS seed
   script for synthetic data (§7).
5. **Ingestion + Zero-Trust Gateway**: parsers (Module A) sit behind the mTLS gateway
   (Module F.1); Tesseract OCR; Inngest wiring, including mounting
   `routes/inngest.routes.ts`’s `serve()` endpoint **[v5]** — functions aren’t invocable
   until that route exists, so do it alongside the first function that needs it rather
   than deferring it. Each ingested file is hashed and anchored via `ledger-service`
   (Module I.2) as the last step of ingestion.
6. **NLP microservice**: NER + relation extraction (Module B), called from
   Express via Inngest.
7. **Face-recognition microservice** (Module G): detection + embedding
   endpoint, **[v4]** the Postgres-first / Pinecone-upsert write path
   (`pinecone-upsert.ts`) and RBAC-filtered Pinecone query (`face-vector.service.ts`),
   threshold + confirmation flow, FIR-based name-inference fallback, and the
   conflicting-identity UX (candidate-vs-existing-Person side-by-side) called out in
   Module G.
8. **Entity resolution + privacy layer**: fuzzy + phonetic matching (Module C.1),
   “did you mean” confirmation flow shared with face-match confirmation, and the
   PII redaction pass (Module F.2) applied to non-relevant entities before graph write.
9. **Graph analytics** (Module D): Neo4j GDS algorithms via Cypher exposed
   as REST endpoints; statistical anomaly scorer directly in TS, wired to
   source-reliability weighting (Module F.5).
10. **Geospatial** (Module H): H3 indexing service, zone-risk scoring,
    scheduled recompute, deck.gl/Google Maps overlay.
11. **Dashboard** (Module E): reagraph view with photo thumbnails, centrality/
    community highlighting, zone map, NL query box (now backed by Pinecone
    `case-narratives` RAG context **[v4]**), the Google sign-in screen + ADMIN
    “invite user” UI **[v3]**, the ledger/audit explorer view (on-chain tx list +
    hash-verify badges), and `web/middleware.ts` **[v5]** gating every route under
    `/graph`, `/map`, `/cases`, `/people`, `/ledger`, and `/admin/*` on a valid Better
    Auth session — build this alongside `sign-in/`, not after the rest of the dashboard,
    so no protected page is ever reachable unauthenticated even mid-build.
12. **Explainability, audit log, RBAC middleware, insider-threat detection**: wire
    globally, not last — the capability matrix is small enough to implement early and
    build everything else against it from day one. Add the daily audit-log anchoring
    job (Module I.3), the smart-contract warrant-verification call in
    `rbac.middleware.ts` (§6), and the insider-threat anomaly job (Module F.4).
13. **Type-safety pipeline** (§5): Zod schemas → OpenAPI spec →
    `openapi-typescript` client, kept in sync via
    `scripts/generate-api-types.sh` on every contract change.

---

## 11. Why Files (PDFs/Images/Scans) Live in Object Storage, Not the Database **[v2 — new]**

Raised as an open question during design — worth stating explicitly since it shapes both
the schema and the evidence-integrity story:

- **Database bloat & backup cost**: every FIR scan, CCTV frame, and bank-statement PDF
  stored as a DB blob inflates every backup, replication snapshot, and restore — none of
  which need to move that data around, since it’s rarely queried *as* SQL rows.
- **Connection-pool pressure**: streaming large binaries through the same connection pool
  used for transactional queries competes with the app’s actual read/write load.
- **Cloudflare R2 is purpose-built for this**: S3-compatible object storage, no egress
  fees, and the backend only ever stores a small object key + metadata row in Postgres —
  the file itself streams directly between R2 and the client via a signed URL.
- **It composes cleanly with the ledger layer**: Postgres stores `{ r2ObjectKey, sha256Hash,
  ledgerTxId }` per evidence file. The **hash**, not the file, is what’s anchored on-chain
  (Module I.2) — so the chain-of-custody story and the “don’t put files in the DB” story
  are really the same design decision looked at from two angles: keep the database for
  metadata and relationships, keep bulk/binary data out of both the database and the chain.
- **[v4]** This is the same underlying principle Pinecone now applies to vectors: keep
  Postgres for metadata and relationships, keep the large/specialized payload (file bytes
  in R2, embedding vectors in Pinecone) in the system built for it, and store only a
  pointer (`r2ObjectKey`, or the shared `id`) in Postgres.

---

## 12. Legal/Privacy Notes to Keep in Mind While Building **[v2 — expanded, v3 — auth note added]**

- Face recognition is the single most legally sensitive module — threshold-
  gated candidate lists only, never auto-accept, mandatory investigator
  confirmation, full audit logging on every query and confirm/reject.
- No bulk export, no open-ended scanning — face matching is constrained to
  persons already in the case system, tied to an active investigation.
- **[v2]** cryptographic hash-chain immutability and data-correction obligations are in tension by
  default — resolved here by anchoring only hashes and access-control transactions,
  never raw personal data (see Module I, closing note). Corrections happen in the
  database; the chain preserves the historical record of what was known when, which is
  the point of a chain of custody, not a conflict with it.
- **[v2]** The cross-agency consortium model (Module I.4) only works if the participating
  organizations actually agree to run peer nodes and share hash-level proofs — for a
  hackathon demo this is simulated with synthetic “agency” identities; for a real
  deployment it requires an actual inter-agency MOU, which is worth one slide
  acknowledging rather than glossing over.
- **[v3]** Google SSO is scoped deliberately narrowly (`email` + `profile` only, §6.2) —
  the app never requests, stores, or has access to the officer’s Gmail, Drive, or
  Calendar data. What Better Auth stores about each user is limited to what’s needed to
  identify and authorize them (name, email, role, station) — worth a line in
  `docs/ethics-privacy-governance.md` alongside the face-data sourcing policy.
- **[v4]** Biometric face embeddings now live in a third-party managed service
  (Pinecone), not just Postgres — worth explicitly noting in
  `docs/ethics-privacy-governance.md` which vendor/region hosts the Pinecone project for
  a real deployment, since “where is the biometric data physically stored” is exactly
  the kind of question an MHA evaluator or a court will ask. The vectors themselves are
  not reversible to a photo, but they are still biometric identifiers and are treated
  with the same encryption-in-transit and access-audit requirements as everything else
  in Module F.
- This is a strategy/build document, not a legal or compliance
  certification — have the face-recognition module, the cryptographic hash-chain consortium design,
  the auth/onboarding flow **[v3]**, **[v4]** the Pinecone data-residency question, and
  the privacy safeguards reviewed by a mentor or legal-tech advisor before any real
  deployment.

---

## 13. Implementation Gaps Closed in v5 **[v5 — new]**

Found by walking §9’s repository tree and asking, for every file that *another* file
referenced by name, “is that file itself actually listed anywhere?” These five weren’t —
each is small individually, but all five are things that work fine in a local demo and
then quietly bite in anything closer to a real deployment.

**13.1 — No `PrismaClient` singleton.** §5 says `repositories/base.repository.ts` wraps
“Prisma CRUD,” and §6.1 says Better Auth is wired up “via a Prisma adapter” — but neither
document ever showed where that `PrismaClient` instance comes from. Left unaddressed,
the natural failure mode is each file quietly doing its own `new PrismaClient()`, which
in dev means a fresh client (and connection pool) spun up on every hot-reload, and in
production means two-plus independent pools competing for the same Postgres
`max_connections` limit for no reason. Fixed by `db/prisma.client.ts` (§5, §9) — one
instance, imported everywhere Postgres is touched.

**13.2 — Inngest functions defined but never wired to an HTTP endpoint.** §4 and §9 list
several Inngest functions (`file-processing.ts`, `pinecone-upsert.ts`,
`zone-risk-recompute.ts`, `audit-log-anchor.ts`, etc.) and Build Order steps 5 and 7
say things “run as Inngest background functions” — but Inngest’s own server needs to
reach the app over HTTP to invoke them (`serve()` from `inngest/express`, mounted at some
route). That mount point never appeared in `routes/`. Fixed by `routes/inngest.routes.ts`
(§9) — without it, every Inngest function in the spec is unreachable regardless of how
correctly it’s implemented.

**13.3 — No global error-handling middleware.** `common/async-handler.ts` (§5) wraps
individual controllers in `try/catch`, which covers errors *inside* a route handler. It
doesn’t cover errors thrown before a handler runs — a malformed JSON body, a client-cert
failure in `zero-trust-gateway.middleware.ts` (Module F.1), or `invite-only.hook.ts`
(§6.3) throwing during Better Auth’s sign-in flow. Express needs one final 4-argument
error-handling middleware, mounted last, so all of these land in the same shaped error
response instead of an unhandled stack trace reaching the client. Fixed by
`common/error-handler.middleware.ts` (§9).

**13.4 — No health-check endpoint.** The Docker Compose stack (§4) runs eight-plus
containers — `backend`, `ner-service`, `face-recognition-service`, `ledger-service`,
Fabric peers/orderer, `web`, Neo4j, Postgres, Inngest Dev Server — several with real
startup-order dependencies (the backend shouldn’t accept ingestion traffic before
Postgres and Neo4j are actually reachable). Nothing in the spec exposed a way for
`depends_on`/orchestration to check that. Fixed by `routes/health.routes.ts` (§9) —
`GET /healthz` checking Postgres, Neo4j, and Pinecone reachability.

**13.5 — No route-level auth gating on the frontend.** §6 builds a thorough
authorization story on the backend (Better Auth session, RBAC middleware, station
scoping, the smart-contract warrant gate), and the frontend’s `<CanAccess>` component
(§5) hides UI a user shouldn’t see — but nothing stopped an unauthenticated request from
directly navigating to `/admin/users` or `/graph` and having the page itself mount before
its data-fetching hooks find out there’s no valid session. `<CanAccess>` is a rendering
decision made *after* the page is already on screen, not a navigation guard. Fixed by
`web/middleware.ts` (§9) — a Next.js edge middleware checking the Better Auth session
cookie and redirecting to `/sign-in` before the protected page renders at all.

**Worth a look later, not blocking:** a couple of smaller items came up during the same
pass that don’t rise to “missing file” but are worth flagging — rate-limiting on
`auth.routes.ts` and the ingestion endpoints (nothing in Module F.1’s zero-trust
perimeter caps request *volume*, only authenticates the source), and Better Auth’s
`trustedOrigins` config for the cross-origin `web` ↔ `backend` split, which needs to be
set explicitly or the browser will quietly reject the session cookie in production.
Neither changes the architecture, so they’re left as follow-ups rather than new files.

---

## Reference links (working notes — not part of the formal spec)

see chat witth claude => https://claude.ai/share/54ff9dfa-3c98-43c8-bcfb-95c9b44be6e0

see chat with gemini => https://share.gemini.google/oCR6wG0U5hoL
see chat with gemini => https://share.gemini.google/uNJSoPHbrrF1
see chat with gemini => https://share.gemini.google/75OhxpknlXWA

map => red and green zones
tanstack query => byok
graphs
i don't think we need a ml model

https://www.cognyte.com/nexyte/ => this is our only competator

// what is we get a two fir of a person with same face but claiming different names , here we need an ml model , may be
// use cloudflre to store pdf  not the db => search why we should not store pdf to db ?? read it here => https://share.gemini.google/gWJrXaAIeoWr
gpt chat => https://chatgpt.com/share/6a9078ab-ebec-83ee-b155-854347ab3903?ogimg=plain
gemini chat => https://share.gemini.google/CUuQoxzBNbSy

