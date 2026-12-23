# AI-Powered Criminal Network Analysis System — Build Spec (v5)

> Companion document to `schema.dbml` (Postgres + Prisma, Cloudflare R2 for files,
> **Pinecone** for vector search **[v4]**). This version formally integrates
> **Blockchain** and **Cybersecurity** as core architectural layers — not bolt-ons —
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
> `embeddingVector` columns (see the schema's own v4→v5 changelog). v4 edits are
> marked **[v4]**.
>
> **[v5]** Closes five implementation gaps that fell out of a review of §9's repository
> tree — each one is something another file *implicitly* depended on but that was never
> actually defined as a file itself: (1) no `PrismaClient` singleton, so
> `repositories/base.repository.ts` and `auth/better-auth.config.ts`'s Prisma adapter had
> no shared place to get a client from; (2) `Inngest` functions were listed but the HTTP
> endpoint that actually lets Inngest invoke them was never mounted; (3) no global Express
> error-handling middleware, only the per-controller `async-handler.ts` wrapper; (4) no
> health-check endpoint for an 8-plus-container Docker Compose stack to depend on; (5) no
> Next.js route-level auth gating, so `web/`'s protected pages relied entirely on
> client-side data-fetch failures rather than actually blocking navigation. None of these
> change any architectural decision from v4 — they fill in load-bearing files that earlier
> versions referenced but never specified. New/changed lines are marked **[v5]**. See §13.

---

## 1. What this system is

A link-analysis / criminal-intelligence platform (same category as IBM i2 Analyst's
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
   RBAC, and an immutable, blockchain-anchored audit trail. **[v2]**
7. **[v2]** Anchors evidence integrity and cross-agency data-sharing on a permissioned
   blockchain, and enforces a zero-trust security perimeter around every data source and
   every investigator action.

It's a **retrospective analysis system over accumulated case data**, not a
real-time streaming system. Every AI-produced suggestion (entity match, face
match, flagged anomaly) requires human confirmation before it's written into
the graph — nothing auto-merges. **[v2]** The same principle now extends to trust: nothing
is treated as tamper-proof because the app says so — it's tamper-*evident* because a hash
of it lives on a ledger the app doesn't control alone.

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
   Evidence Hash ──► Ledger Service ──► Permissioned Blockchain (Hyperledger Fabric)
   (chain of custody, tamper-evident anchor)     ⇄     Smart Contract Access Gate
                                    │                  (warrant-gated release for the
                                    ▼                   most sensitive record types)
                Knowledge Graph (Neo4j) — nodes + confidence-scored edges
                                    ▼
   ┌────────────────────────────────────────────────────────────────────┐
   │  Graph Analytics Engine                                             │
   │  • Centrality (key players)   • Community detection (gangs)         │
   │  • Link prediction (hidden ties)  • Anomaly detection (statistical) │
   │  • Source-reliability weighting (adversarial/poisoned-input defense)│
   └────────────────────────────────────────────────────────────────────┘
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
                on-chain, so even a compromised database can't rewrite history.

        Pinecone (external, managed) ⇄ two indexes: `face-embeddings` (512-d) and
        `case-narratives` (1536-d) — vectors only; Postgres stays the source of truth
        for every other field on the rows that own them. [v4]
```

**Why an LLM layer AND graph algorithms, not one or the other:** the LLM is a
*translation* layer (natural language → Cypher query) for retrieval. Graph
algorithms (centrality, community detection, link prediction, anomaly
detection) are computations over the whole graph structure that an LLM can't
reliably perform — that's the actual "intelligence," and it stays explainable
in a way "the LLM said so" is not.

**[v2] Why blockchain sits where it does:** it is deliberately placed *after* entity
resolution and *before* the graph write, not wrapped around the whole pipeline. The
ledger's job is narrow — anchor the integrity of *evidence* and *access decisions*, not
store or process criminal intelligence itself. Raw case data never touches the chain;
only hashes and access-control transactions do (see §3, Module I).

---

## 3. Core Modules

### Module A — Multi-Source Data Ingestion
Parsers for FIR text (PDF/scanned), CDR CSVs, bank statements, surveillance
text, social media JSON, criminal history records, and photos. Each parser
implements a shared contract (`parse(rawInput): NormalizedRecord`) so adding
a new source type doesn't touch orchestration logic. Heavy/slow steps (OCR,
batch NER, face detection/embedding) run as **Inngest background functions**
so uploads don't block the API. **[v2]** Every source connects through the
Zero-Trust Ingestion Gateway (Module F.1) before it reaches a parser.

### Module B — NLP Entity & Relationship Extraction
- **NER**: person names/aliases, phone numbers, vehicle plates (Indian format
  + fuzzy OCR correction), locations, organizations, weapons, dates/events.
- **Relation extraction**: "X called Y", "X transferred money to Y", "X seen
  at location Z with W".
- Feeds both entity resolution (C.1) and face-based identity resolution (G)
  as their fallback signal.
- Indic-language NER (Hindi/regional) is a differentiator worth building if
  time allows.

### Module C — Entity Resolution & Knowledge Graph

**C.1 — Resolution logic** (don't trust "Rahul" == "Mahul", and don't trust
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
  communication volume, "new-edge-before-incident" temporal heuristics.
  This describes *behavior over time*, distinct from centrality/community
  which describe *structure*.
- **Temporal/timeline analysis**: how the network evolved.
- **Network resilience (stretch)**: simulate node removal → fragmentation.

### Module E — Investigator Dashboard
- Interactive graph (reagraph, WebGL) — zoom into a suspect, expand
  neighbors, filter by time/case, render `Person` nodes with face-crop
  thumbnails where available.
- **"Why is this flagged?" panel** on every AI-generated insight — source
  records + algorithm + score, e.g. "betweenness 0.82, based on 14 calls +
  3 shared-case co-occurrences" or "face match 91% cosine similarity
  (Pinecone `face-embeddings` index) **[v4]**."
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
because it's "internal."

**F.2 — Privacy-Preserving Entity Resolution.** Many CDRs/financial records/social
media posts involve **innocent people** incidentally swept up in the data. Apply
k-anonymity or lightweight differential-privacy techniques to entities that resolve as
not-relevant-to-the-case before they're written into the graph, so the system surfaces
criminal networks without needlessly exposing private citizens' data. Strong
ethical/legal selling point for an MHA evaluator.

**F.3 — RBAC / ABAC.** See §6. Three roles at the app layer, escalated for the most
sensitive actions by a smart-contract warrant gate (Module I.5). **[v3]** Identity
(who is this person, really) is established via **Better Auth** + invite-only **Google
Workspace SSO** (§6); authorization (what are they allowed to do) stays entirely the
app's own typed `RBAC_POLICY` matrix — the identity provider is never trusted to assert
a role on its own. **[v4]** The `INSPECTOR` role's station-scoped `faceMatch` permission
is now enforced as a **Pinecone metadata filter** at query time (§8), not a Postgres
`WHERE` clause after the fact.

**F.4 — Insider-Threat & Usage Anomaly Detection.** The `AUDIT_LOGGER` role's read
access to the audit log isn't just for compliance review — a background job applies the
same statistical approach as Module D (rolling z-score on query volume/velocity) to
*investigator behavior itself*: e.g., flag a user suddenly querying an unusually large
number of unrelated suspects, or accessing face-match results far outside their assigned
station's cases. This is the realistic threat model for a system like this: the person
most likely to misuse it is someone already authorized to use it.

**F.5 — Adversarial/Poisoned-Input Defense.** Criminal networks have a direct incentive
to feed the system bad data — fake CDR entries, spoofed social accounts, disinformation
— to mislead the graph. Every ingested record carries a source-reliability score (source
type, historical accuracy, corroboration count) that feeds into edge confidence (C.2) and
is surfaced in the "why flagged" panel (Module E), rather than any single unverified
source being able to unilaterally create or strengthen a link.

**F.6 — Key Management.** Field-level encryption keys (for PII), the Fabric MSP
private keys used to sign ledger transactions (Module I), the `BETTER_AUTH_SECRET` +
Google OAuth client secret used by the auth layer (§6) **[v3]**, and **[v4]** the
**Pinecone API key** are all managed by a dedicated key vault (HashiCorp Vault
self-hosted, or a cloud KMS) — never stored alongside application code or in plain
environment variables.

**F.7 — Secure Multi-Party Computation (future-scope).** Where the blockchain
consortium model (Module I.4) isn't enough — e.g., computing a joint risk score across
bank + telecom + police data *without any party ever decrypting the others' raw values*
— SMPC is the natural next step. Flagged as future-scope rather than MVP: it solves a
real problem but adds real implementation cost, and the permissioned-ledger consortium
already covers the core "prove a link exists without sharing raw data" need for a
hackathon-scale build.

**Additional standing controls:**
- Encryption at rest and in transit; field-level encryption specifically for PII (names,
  phone numbers, addresses, national ID numbers).
- Face embeddings treated as biometric PII — encrypted at rest, never exported in bulk,
  every match query audit-logged with user/timestamp/score. **[v4]** The vectors
  themselves live only in Pinecone (never in application logs or exports); Postgres and
  Pinecone are both covered by the same "no bulk export" rule.
- Immutable, append-only audit log tied to a user and timestamp on every query, graph
  expansion, face-match, and export — now hash-anchored on-chain (Module I.3).
- No bulk export without explicit, logged authorization.
- **[v3]** Short-lived, revocable Better Auth session tokens (issued via the `bearer`
  plugin) in place of hand-rolled JWTs, least-privilege scoped API access.

### Module G — Face Recognition & Photo-Based Identity Resolution **[v4 — pipeline step 2 rewritten around Pinecone]**

Goal: given an unlabeled face in a photo, answer "who is this?" — and if the
system doesn't know, infer a candidate name from the same case's FIR
narrative rather than guessing silently.

**Pipeline:**
1. Image ingested (Module A) → Inngest function calls the isolated
   **face-recognition microservice**, which detects faces and returns a
   512-d embedding + bounding box + detector confidence per face.
2. **[v4]** The embedding is written to Postgres first as a new `FaceEmbedding` row
   (`pineconeSyncedAt: NULL`), then a background function upserts the vector — plus
   filterable metadata (`personId`, `policeStationId`, `status`) — into the Pinecone
   **`face-embeddings`** index (cosine similarity, dimension 512), keyed by that row's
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
   `status: UNIDENTIFIED`. Re-read the same image's linked FIR narrative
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
built to catch — it doesn't need a separate model. What it *does* need is a clear
resolution UX: when a new face-match candidate crosses threshold against a `Person` who
already has a different confirmed name/FIR attached, don't silently merge — surface both
FIRs side by side with the match score and let the investigator confirm a
merge/alias-link. This is the same "never auto-correct" rule as C.1, applied to faces.

Applies the exact same "never silently auto-correct, always show confidence,
require human confirmation" principle as C.1 — face recognition doesn't get
an exemption from that rule; if anything, a stricter one.

### Module H — Geospatial Crime Zone Risk Mapping

- **Base layer**: Google Maps (`@vis.gl/react-google-maps`) with per-incident
  markers (case ID, FIR number, date, offense type), click-through to case
  detail/graph view.
- **Zone layer**: crime locations bucketed into an **H3 hex grid** (`h3-js`,
  resolution ~8–9). Each hex gets a severity-weighted, time-decayed risk
  score, normalized 0–1, banded **green (<0.33) / amber (0.33–0.66) /
  red (>0.66)**.
- **Rendering**: `deck.gl`'s `H3HexagonLayer`, composited onto the Google
  base map via `@deck.gl/google-maps`'s `GoogleMapsOverlay` — GPU-accelerated,
  and the banding maps directly to an interpretable risk level rather than
  a raw density heatmap.
- **Recomputation**: an Inngest cron function recomputes zone scores on a
  schedule (not per-request) and caches results in `CrimeZoneScore`.
- **Filters**: offense type, time window, jurisdiction — read-only, open to
  every role (geographic risk awareness isn't case-sensitive the way
  individual case content is).

### Module I — Blockchain & Trust Layer **[v2 — new]**

**I.1 — Why a *permissioned* blockchain, not a public one.** There's no need for public
consensus, mining, or gas fees here — the participants (police, banks, telecom
providers, intelligence agencies) are known, vetted organizations, not anonymous
strangers. A permissioned ledger (**Hyperledger Fabric**) fits: each agency runs its own
peer node under its own MSP (membership service provider) identity, joined to a shared
channel, with no public token economy to manage. This is the honest reason blockchain
belongs in this project — not because it's trendy, but because "multiple
semi-trusting organizations need a shared source of truth" is exactly the problem Fabric
was designed for.

**I.2 — Chain of custody / evidence hash-anchoring.** Every ingested evidence file
(FIR scan, CDR export, bank statement, surveillance recording) is SHA-256 hashed at
ingestion. The hash — never the file itself — is submitted to the `EvidenceLedgerContract`
chaincode and anchored on-chain with a timestamp and source agency ID. Any later
modification to the stored file is detectable by re-hashing and comparing to the
on-chain value. This directly supports courtroom admissibility of digital evidence.

**I.3 — Immutable audit trail anchoring.** The Postgres `AuditLog` table remains the
day-to-day queryable audit store (fast reads for the dashboard), but a scheduled job
hashes each day's audit entries in batch and anchors that hash on-chain. This makes the
audit log itself tamper-evident: even a compromised database admin can't quietly rewrite
history without the daily hash failing to match.

**I.4 — Cross-agency data-sharing consortium.** Model police, banks, telecom providers,
and intelligence agencies as **separate Fabric organizations on a shared channel**
(`PoliceOrg`, `BankOrg`, `TelecomOrg`, `IntelOrg`). Instead of one agency handing raw
records to another, each agency submits a hash/proof that a record exists (e.g., "this
phone number appears in one of our CDRs") so the system can confirm a cross-source link
without any agency ever seeing another's raw dataset. This is the load-bearing blockchain
feature for the "Blockchain & Cybersecurity" theme — it's solving actual data-sharing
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
service — consistent with the rest of the system's architecture, not a special case.

**[v2] Important design boundary — blockchain immutability vs. data-protection
obligations.** Immutable ledgers and "right to correction/erasure" requirements are in
tension. This is resolved by never putting raw personal data on-chain — only hashes and
access-control transactions. If a record is later found to be wrong, the *database*
record is corrected/removed as normal; the old on-chain hash simply becomes historical
evidence that "this was the state as of that date," which is exactly what a chain of
custody is supposed to preserve, not a liability.

---

## 4. Tech Stack **[v2 — expanded, v3 — auth row updated, v4 — vector search row replaced]**

| Layer | Choice | Notes |
|---|---|---|
| Backend API | Node.js + TypeScript, Express | `routes/ → controllers/ → services/`, plus DRY primitives in §5 |
| Validation & type bridge | Zod → `@asteasolutions/zod-to-openapi` → `openapi-typescript` + `openapi-fetch` | One schema drives validation, TS types, and the frontend's generated client (§5) |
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
| **[v2] Blockchain ledger** | **Hyperledger Fabric** (permissioned) | Multi-org channel: `PoliceOrg`, `BankOrg`, `TelecomOrg`, `IntelOrg`; local test network via `network/docker-compose-fabric.yaml` |
| **[v2] Chaincode (smart contracts)** | `fabric-contract-api` + `fabric-shim` (Node.js/TypeScript chaincode) | `EvidenceLedgerContract`: `AnchorEvidenceHash`, `VerifyEvidenceHash`, `LogAuditAnchor`, `GrantWarrantAccess` |
| **[v2] Ledger client** | `ledger-service` — isolated Node.js microservice, `@hyperledger/fabric-gateway` SDK | Same isolation pattern as `ner-service`/`face-recognition-service` (Module I.7) |
| **[v2] Key management** | HashiCorp Vault (self-hosted) or cloud KMS | Manages Fabric MSP private keys, field-level PII encryption keys, Better Auth/Google OAuth secrets, and **[v4]** the Pinecone API key (Module F.6) |
| **[v2] Zero-trust gateway** | mTLS via reverse proxy (Traefik/Caddy) in front of ingestion routes | Per-source client certs for CDR/bank/telecom ingestion endpoints (Module F.1) |
| **[v2] Privacy-preserving layer** | Custom k-anonymity/differential-privacy utilities (TS) | Applied to non-case-relevant entities before graph write (Module F.2) |
| **[v3] Auth & identity** | **Better Auth** (TypeScript auth framework), Prisma adapter, `bearer` + `admin` plugins | Mounted directly on the Express backend — no separate auth service/database |
| **[v3] SSO provider** | Google OAuth 2.0 via Better Auth's Google provider, Workspace-domain-restricted (`hd` param) | Identity only — never used to assert role/authorization (§6) |
| Frontend | Next.js + React + TypeScript + shadcn/ui + Recharts/D3 | |
| Data fetching | TanStack Query via the resource-hook factory (§5) | |
| Database | PostgreSQL + Prisma | See `schema.dbml`. **[v4]** No `pgvector` extension needed anymore — embeddings live in Pinecone; Postgres is back to plain relational + `jsonb` |
| File storage | Cloudflare R2 (S3-compatible object storage) | PDFs/images/scans never stored as DB blobs — see §11 |
| Auth & security | Better Auth (Google Workspace SSO, invite-only onboarding, §6) **[v3]** + typed `RBAC_POLICY` object (§6) via Express middleware, field-level encryption (`crypto`) | |
| Deployment | Docker Compose (backend, ner-service, face-recognition-service, ledger-service, Fabric peers/orderer, web, Neo4j, Postgres, Inngest Dev Server) | **[v4]** Pinecone is external/managed — no container for it; just `PINECONE_API_KEY`/`PINECONE_HOST` env vars sourced from Vault. Kubernetes manifests as future-scope only |

**Two isolated Python microservices, on purpose**: the strongest pretrained
multilingual/Indic NER models and the strongest face-recognition models
(ArcFace/InsightFace) are Python-ecosystem. Both are small FastAPI services
that do "input in → structured JSON out," containerized, called from Express
like any other API. **[v2] `ledger-service` follows the identical pattern** in Node.js
instead of Python, since the Fabric Gateway SDK is native to that ecosystem. Core
platform stays TypeScript end-to-end; inference and ledger interaction are both
offloaded to narrow, typed, containerized services. **[v3]** Auth is the one exception
to "isolate it as its own service" — Better Auth is designed to be mounted in-process on
the app's own backend, so it stays a library dependency of `backend/`, not a tenth
container. **[v4]** Pinecone is the other exception in the opposite direction — it's not
isolated as *our* service at all, because it's already someone else's managed service;
`backend/` talks to it directly via the official SDK, the same way it talks to Cloudflare
R2.

**No tRPC, no monorepo tooling.** tRPC's type-safety win only pays off inside
a linked-package monorepo, which adds tooling surface this project doesn't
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
  "reuse across hot-reloads in dev" guard (stash it on `globalThis` in
  non-production so `tsx watch`/`ts-node-dev` doesn't spin up a fresh client —
  and a fresh connection pool — on every file save). Everything that touches
  Postgres imports *this* client rather than constructing its own:
  `repositories/base.repository.ts` for ordinary CRUD, and
  `auth/better-auth.config.ts`'s Prisma adapter (§6.1) for auth tables. One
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

The v2 sketch used raw `jose` + hand-written JWT issuance/verification. That's more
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
a station admin, an audit officer) — there is no "public" user to onboard. So:

- **No email/password sign-up at all.** Password reset flows, "is this a strong
  password" checks, and credential-stuffing surface area are eliminated by not building
  password auth in the first place, rather than building it and then trying to secure it.
- **Google OAuth is the only sign-in method**, via Better Auth's built-in Google
  provider (`socialProviders.google` in `better-auth.config.ts`).
- **Workspace-domain restriction**: the Google provider is configured with the `hd`
  (hosted domain) parameter set to `ALLOWED_GOOGLE_WORKSPACE_DOMAIN` (a Zod-validated
  entry in `env.ts`) — the deploying agency's own Google Workspace domain in a real
  deployment. Anyone outside that Workspace can't complete the OAuth consent screen for
  this app at all in production. (For the hackathon demo, this is a normal Google
  account gated only by the invite allowlist below, since a real departmental Workspace
  isn't available to demo against.)
- **Minimal scope**: only the `email` and `profile` OAuth scopes are requested — no
  Gmail, Drive, or Calendar access. The app only needs Google to answer "who is this
  person," never to act on their Google account.

### 6.3 — Invite-only onboarding: authorization stays inside the app, not Google

Domain restriction alone isn't the access-control boundary — plenty of people share a
Workspace domain who shouldn't get an `ADMIN` account. The actual control is invite-only
provisioning:

1. An `ADMIN` creates an `InvitedUser` row ahead of time — `email`, intended `role`
   (`INSPECTOR` / `ADMIN` / `AUDIT_LOGGER`), `policeStationId` (for `INSPECTOR`),
   `status: PENDING`.
2. Better Auth's `databaseHooks.user.create.before` hook runs on every first-time
   Google sign-in and checks the incoming email against `InvitedUser`:
   - **Match, status `PENDING`** → allow the account to be created; copy `role` and
     `policeStationId` onto Better Auth's own `user` record via its `additionalFields`
     config; flip `InvitedUser.status` to `ACTIVE`.
   - **No match** → the hook throws, Better Auth rejects the sign-in, and the person
     sees "your account hasn't been provisioned — contact your station admin." No
     `user` row is ever created for that email.
3. The net effect: Google OAuth only ever proves *identity* — this Google account
   belongs to this person. It never gets to decide *authorization*. That decision lives
   entirely in `InvitedUser`, a table only an `ADMIN` can write to.

`role` and `policeStationId` live as **`additionalFields` directly on Better Auth's own
`user` table** (via the Prisma adapter) rather than a second parallel profile table —
one row per person, one place role changes get made.

### 6.4 — Sessions, revocation, and account lifecycle

- Better Auth's **`bearer` plugin** issues a short-lived, rotating session token on
  sign-in, sent by the Next.js frontend as `Authorization: Bearer <token>` on every API
  call — the same "short-lived, least-privilege credential" property the old JWT sketch
  was going for, but Better Auth owns issuance, rotation, and revocation instead of
  hand-written `jose` code.
- Revoking a compromised or offboarded user's access is one call
  (`auth.api.revokeSession` / `revokeUserSessions`), immediately invalidating every
  active session for that account, rather than waiting out a token's natural expiry.
- Better Auth's **`admin` plugin** handles account lifecycle — disabling (`banUser`) an
  offboarded or suspended officer's account revokes their sessions immediately, which
  matters more here than in a typical consumer app: someone transferred out of a
  station or under investigation themselves shouldn't retain live API access for the
  length of a token's lifetime.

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
  attached to the request by Better Auth's Express middleware, instead of decoding a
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
`rbac.middleware.ts` additionally calls `ledger-service`'s `/verify-warrant` endpoint,
which checks that a `GrantWarrantAccess` transaction (Module I.5) exists on-chain for that
case ID. No warrant transaction, no escalation — regardless of what the app-level role
would otherwise allow. This puts legal authorization outside the application's own
database, where a compromised app server can't forge it. **[v3]** This is deliberately a
*second*, independent gate from Better Auth: Better Auth answers "who is this and what's
their base role"; the on-chain check answers "is there a judicial warrant for this
specific escalated action." Neither is allowed to substitute for the other.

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
- **[v2] Ledger demo data**: for the demo, seed 3–4 synthetic "agencies" as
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
  (rather than stubbing `pineconeSyncedAt` as pre-filled) — the "same face, two FIRs,
  two different names" demo scenario (§Module G) only works live if the seeded vectors
  are genuinely queryable in Pinecone, not just present in Postgres.
- **Fingerprints**: out of scope — don't fake biometric fingerprint data;
  describe as a future NAFIS integration point if asked.

**Face data — stricter category even when synthetic:**
- Use AI-generated synthetic faces (StyleGAN-style "this person does not
  exist" generators) — no real individual's likeness in the dataset.
- If a public face dataset (e.g. LFW) is used to sanity-check the pipeline
  during development, keep it out of anything actually demoed or shipped,
  and never present it as real data.
- Document the sourcing strategy in `docs/ethics-privacy-governance.md`.

---

## 8. Vector Search — Pinecone **[v4 — replaces pgvector entirely]**

### 8.1 — Two indexes, not one

Face embeddings (Module G) and case-narrative embeddings (semantic search / NL-to-Cypher
RAG context) now live in **Pinecone** instead of pgvector. Pinecone indexes are
fixed-dimension, and these two embedding types don't share a dimension, so they get two
separate indexes:

| Index | Dimension | Metric | Backing Postgres table |
|---|---|---|---|
| `face-embeddings` | 512 | cosine | `FaceEmbedding` |
| `case-narratives` | 1536 | cosine | `CaseNarrativeEmbedding` |

### 8.2 — Why Pinecone over pgvector for this system specifically

- **Query load isolation.** Face-match and semantic-search query volume is genuinely
  unpredictable at national scale — a burst of face-match queries no longer competes
  with the same Postgres connection pool that's handling case writes and audit-log
  inserts, because it isn't going through Postgres at all.
- **Native metadata filtering solves the RBAC-scoping problem directly.** An
  `INSPECTOR`'s `faceMatch` permission is `scoped` (own station only, §6). With
  Pinecone, that's `index.query({ vector, filter: { policeStationId: { $eq:
  userStationId } }, topK: 5 })` — the scoping happens *inside* the vector search
  itself, not as a second pass filtering already-fetched results.
- **One less extension/version to operate.** Postgres drops the `pgvector` extension
  entirely and goes back to being a plain relational + `jsonb` database — no index-type
  tuning (ivfflat vs. hnsw), no recall/build-time tradeoffs to manage ourselves.

### 8.3 — Postgres stays the source of truth for everything except the raw vector

`FaceEmbedding` and `CaseNarrativeEmbedding` rows keep **all** their existing metadata —
`personId`, `suspectId`, `evidenceFileId`, `confidence`, `status`, `caseId`, etc. The
row's own `id` (uuid) **is** the Pinecone vector id — there is no separate mapping table
or extra id column to keep in sync (see `schema.dbml`'s v4→v5 changelog for the exact
column-level diff, including the new denormalized `FaceEmbedding.policeStationId` that
makes the RBAC filter above possible without a join Pinecone can't perform).

### 8.4 — Write path (why `pineconeSyncedAt` exists)

Postgres and Pinecone are two independently-written systems, so "insert row, then upsert
vector" isn't atomic. The write path is deliberately Postgres-first:

1. Insert the `FaceEmbedding` / `CaseNarrativeEmbedding` row in Postgres first — this is
   the durable, queryable record. `pineconeSyncedAt` starts `NULL`.
2. An Inngest background function (`pinecone-upsert.ts`) upserts the vector plus
   filterable metadata to the relevant Pinecone index, keyed by the row's own `id`, and
   retries with backoff on failure — Inngest's durability means this isn't a
   fire-and-forget call.
3. On successful upsert, the function stamps `pineconeSyncedAt`.

A row that exists in Postgres with `pineconeSyncedAt IS NULL` is a legitimate,
visible-in-the-UI-as-"processing" state (surfaced honestly rather than hidden — e.g. "face
match pending" in the dashboard). A vector that's queryable in Pinecone but missing from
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

**Semantic search over case narratives (NL-query RAG context / "similar MO"):**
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


```prisma
// ============================================================================
// Criminal Network Analysis System — Prisma Schema
// Postgres (relational source-of-truth) + Cloudflare R2 (files, ptr only)
// + Neo4j (graph, not modeled here) + Pinecone (vectors, ptr only via `id`)
// ============================================================================
// Design notes (read before extending this file):
//
// 1. This is the RELATIONAL source of truth. Neo4j holds the *graph*
//    projection (nodes/edges) built FROM these rows — we don't model Neo4j
//    here. Postgres owns durable records; the graph is a queryable view
//    derived from them, not the other way around.
//
// 2. Vectors never live here (§8 of the spec). FaceEmbedding /
//    CaseNarrativeEmbedding store metadata + `pineconeSyncedAt` only. The
//    row's own `id` IS the Pinecone vector id — no separate mapping table.
//
// 3. Files never live here either (§11). EvidenceFile stores an R2 object
//    key + sha256 hash + ledger tx id — never bytes.
//
// 4. Graph "edge" tables (CallRecord, Transaction, CoOccurrence, ...) are
//    kept because they are themselves SOURCE DATA (a CDR row, a bank
//    transaction row) that gets *loaded into* Neo4j — they are not modeled
//    "just because the graph has an edge type." Each carries the
//    timestamp + source + confidenceScore the spec calls for on every edge.
//
// 5. Deliberately NOT linked, to avoid transitive-linking rubbish:
//    - Person is never linked directly to Phone/Vehicle/BankAccount as a
//      hard FK column. That relationship is exactly what `Ownership` (an
//      edge, itself confidence-scored and revisable) exists to express —
//      a person "owning" a phone is a claim, not a fact, until an
//      investigator confirms it. Hardcoding personId onto Phone would
//      bake in an unconfirmed, un-scored assumption.
//    - EvidenceFile links to Case (it belongs to an investigation) but NOT
//      to every entity extracted from it — that provenance already lives
//      on each edge/candidate row's own `evidenceFileId`/`sourceId`, so we
//      don't also duplicate it as a many-to-many on EvidenceFile itself.
//    - AuditLog and LedgerAnchor are intentionally loosely coupled
//      (resourceType + resourceId as a polymorphic pointer, not a real FK)
//      because they must be able to reference literally any resource type
//      in the system, present or future, without a schema migration each
//      time, and because an audit row must still exist even if the
//      resource it describes is later deleted.
//    - FaceEmbedding.policeStationId is intentionally DENORMALIZED (copied
//      from Case→PoliceStation at write time) per §8.3/§9 — it's what lets
//      the Pinecone RBAC metadata filter work without a join Pinecone can't
//      perform. This is the one deliberate exception to "don't duplicate
//      data," called out explicitly rather than accidental.
// ============================================================================

generator client {
  provider = "prisma-client-js"
}

datasource db {
  provider = "postgresql"
  url      = env("DATABASE_URL")
}

// ============================================================================
// AUTH — Better Auth tables (§6). Shapes match what the Prisma adapter
// expects; `role` / `policeStationId` are Better Auth `additionalFields`
// living directly on `User`, not a second profile table (§6.3).
// ============================================================================

enum Role {
  INSPECTOR
  ADMIN
  AUDIT_LOGGER
}

enum InviteStatus {
  PENDING
  ACTIVE
  REVOKED
}

model User {
  id            String   @id @default(cuid())
  name          String
  email         String   @unique
  emailVerified Boolean  @default(false)
  image         String?
  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt

  // additionalFields (Better Auth) — authorization, never asserted by Google
  role            Role
  policeStationId String?
  policeStation   PoliceStation? @relation(fields: [policeStationId], references: [id])

  banned         Boolean   @default(false) // Better Auth `admin` plugin
  banReason      String?
  banExpires     DateTime?

  sessions Session[]
  accounts Account[]

  // reverse relations — kept minimal, only what's actually queried from User
  invitedUsersCreated InvitedUser[]     @relation("InvitedBy")
  auditLogs           AuditLog[]
  entityReviews       EntityResolutionCandidate[]
  caseExports         CaseExport[]
  warrantsGranted     WarrantAccess[]

  @@map("user")
}

model Session {
  id        String   @id @default(cuid())
  token     String   @unique
  userId    String
  user      User     @relation(fields: [userId], references: [id], onDelete: Cascade)
  expiresAt DateTime
  ipAddress String?
  userAgent String?
  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  @@index([userId])
  @@map("session")
}

model Account {
  id                    String    @id @default(cuid())
  userId                String
  user                  User      @relation(fields: [userId], references: [id], onDelete: Cascade)
  providerId            String // "google"
  accountId             String // Google's subject id
  accessToken           String?
  refreshToken          String?
  idToken               String?
  accessTokenExpiresAt  DateTime?
  refreshTokenExpiresAt DateTime?
  scope                 String? // "email profile" (§6.2 — minimal scope)
  password              String? // unused — no password auth (§6.2), kept for adapter shape
  createdAt             DateTime  @default(now())
  updatedAt             DateTime  @updatedAt

  @@unique([providerId, accountId])
  @@index([userId])
  @@map("account")
}

model Verification {
  id         String   @id @default(cuid())
  identifier String
  value      String
  expiresAt  DateTime
  createdAt  DateTime @default(now())
  updatedAt  DateTime @updatedAt

  @@index([identifier])
  @@map("verification")
}

// Invite-only onboarding gate (§6.3) — the actual authorization boundary.
model InvitedUser {
  id              String       @id @default(cuid())
  email           String       @unique
  role            Role
  policeStationId String?
  policeStation   PoliceStation? @relation(fields: [policeStationId], references: [id])
  status          InviteStatus @default(PENDING)
  invitedById     String
  invitedBy       User         @relation("InvitedBy", fields: [invitedById], references: [id])
  createdAt       DateTime     @default(now())
  activatedAt     DateTime?

  @@index([status])
  @@map("invited_user")
}

// ============================================================================
// ORG STRUCTURE
// ============================================================================

model PoliceStation {
  id        String   @id @default(cuid())
  name      String
  code      String   @unique
  district  String
  state     String
  createdAt DateTime @default(now())

  users        User[]
  invitedUsers InvitedUser[]
  cases        Case[]

  @@map("police_station")
}

// ============================================================================
// CASE — the anchor every source record and entity ultimately traces back to
// ============================================================================

enum CaseStatus {
  OPEN
  UNDER_INVESTIGATION
  CLOSED
  ARCHIVED
}

model Case {
  id              String     @id @default(cuid())
  firNumber       String     @unique
  policeStationId String
  policeStation   PoliceStation @relation(fields: [policeStationId], references: [id])
  offenseType     String
  narrative       String
  status          CaseStatus @default(OPEN)
  latitude        Float?
  longitude       Float?
  createdAt       DateTime   @default(now())
  updatedAt       DateTime   @updatedAt

  evidenceFiles         EvidenceFile[]
  personLinks           PersonCase[]
  callRecords           CallRecord[]
  transactions          Transaction[]
  coOccurrences         CoOccurrence[]
  narrativeEmbeddings   CaseNarrativeEmbedding[]
  caseExports           CaseExport[]
  warrantAccesses       WarrantAccess[]

  @@index([policeStationId])
  @@index([status])
  @@map("case")
}

// ============================================================================
// CORE ENTITIES (graph nodes' relational source)
// Kept deliberately "flat" — no direct FK to each other. Any relationship
// between two of these is an explicit, confidence-scored edge below.
// ============================================================================

enum PersonStatus {
  IDENTIFIED
  UNIDENTIFIED
}

enum IdentitySource {
  CONFIRMED       // investigator-confirmed identity
  FIR_INFERRED    // named only via NER on a linked FIR narrative (Module G.4)
  MANUAL          // named manually by an investigator with no face match
}

model Person {
  id             String         @id @default(cuid())
  fullName       String?
  aliases        String[]       @default([])
  dateOfBirth    DateTime?
  gender         String?
  status         PersonStatus   @default(UNIDENTIFIED)
  identitySource IdentitySource?
  photoR2Key     String? // representative thumbnail, R2 object key — not the file itself
  createdAt      DateTime       @default(now())
  updatedAt      DateTime       @updatedAt

  caseLinks              PersonCase[]
  faceEmbeddings         FaceEmbedding[]
  ownershipClaims        Ownership[]
  coOccurrencesAsA       CoOccurrence[]           @relation("CoOccurrencePersonA")
  coOccurrencesAsB       CoOccurrence[]           @relation("CoOccurrencePersonB")
  associationsAsA        FamilyOrAssociate[]      @relation("AssociatePersonA")
  associationsAsB        FamilyOrAssociate[]      @relation("AssociatePersonB")
  resolutionCandidatesAs EntityResolutionCandidate[] @relation("CandidatePerson")

  @@index([status])
  @@map("person")
}

// A person's involvement in a specific case — needed because Person is
// case-independent (the same person can recur across cases) but their role
// in each case is not.
enum PersonRoleInCase {
  SUSPECT
  VICTIM
  WITNESS
  ASSOCIATE
}

model PersonCase {
  id       String           @id @default(cuid())
  personId String
  person   Person           @relation(fields: [personId], references: [id], onDelete: Cascade)
  caseId   String
  case     Case             @relation(fields: [caseId], references: [id], onDelete: Cascade)
  role     PersonRoleInCase
  addedAt  DateTime         @default(now())

  @@unique([personId, caseId, role])
  @@index([caseId])
  @@map("person_case")
}

model Phone {
  id        String   @id @default(cuid())
  number    String   @unique
  carrier   String?
  createdAt DateTime @default(now())

  callsAsCaller       CallRecord[]     @relation("CallerPhone")
  callsAsCallee       CallRecord[]     @relation("CalleePhone")
  ownershipClaims     Ownership[]

  @@map("phone")
}

model Vehicle {
  id           String   @id @default(cuid())
  plateNumber  String   @unique // XX-00-XX-0000
  vehicleType  String?
  createdAt    DateTime @default(now())

  ownershipClaims Ownership[]

  @@map("vehicle")
}

model BankAccount {
  id            String   @id @default(cuid())
  accountNumber String   @unique
  bankName      String
  ifsc          String?
  createdAt     DateTime @default(now())

  transactionsSent     Transaction[] @relation("FromAccount")
  transactionsReceived Transaction[] @relation("ToAccount")
  ownershipClaims      Ownership[]

  @@map("bank_account")
}

model Location {
  id        String   @id @default(cuid())
  name      String?
  latitude  Float
  longitude Float
  h3Index   String? // resolution ~8-9, for zone aggregation (Module H)
  createdAt DateTime @default(now())

  coOccurrences    CoOccurrence[]
  physicalProximities PhysicalProximity[]

  @@index([h3Index])
  @@map("location")
}

// ============================================================================
// EDGES — each mirrors a Neo4j edge type (§3 C.2), carries
// timestamp + sourceReliability + confidenceScore, and is itself SOURCE DATA
// (a literal CDR/transaction/sighting row), not a derived graph artifact.
// ============================================================================

enum SourceReliabilityTier {
  UNVERIFIED
  LOW
  MEDIUM
  HIGH
  CORROBORATED
}

model CallRecord {
  id               String                @id @default(cuid())
  caseId           String
  case             Case                  @relation(fields: [caseId], references: [id])
  callerPhoneId    String
  callerPhone      Phone                 @relation("CallerPhone", fields: [callerPhoneId], references: [id])
  calleePhoneId    String
  calleePhone      Phone                 @relation("CalleePhone", fields: [calleePhoneId], references: [id])
  occurredAt       DateTime
  durationSeconds  Int?
  sourceEvidenceId String?
  sourceEvidence   EvidenceFile?         @relation(fields: [sourceEvidenceId], references: [id])
  reliability      SourceReliabilityTier @default(UNVERIFIED)
  confidenceScore  Float                 @default(1.0)
  createdAt        DateTime              @default(now())

  @@index([caseId])
  @@index([callerPhoneId])
  @@index([calleePhoneId])
  @@map("call_record")
}

model Transaction {
  id                String                @id @default(cuid())
  caseId            String
  case              Case                  @relation(fields: [caseId], references: [id])
  fromAccountId     String
  fromAccount       BankAccount           @relation("FromAccount", fields: [fromAccountId], references: [id])
  toAccountId       String
  toAccount         BankAccount           @relation("ToAccount", fields: [toAccountId], references: [id])
  amount            Decimal               @db.Decimal(14, 2)
  occurredAt        DateTime
  sourceEvidenceId  String?
  sourceEvidence    EvidenceFile?         @relation(fields: [sourceEvidenceId], references: [id])
  reliability       SourceReliabilityTier @default(UNVERIFIED)
  confidenceScore   Float                 @default(1.0)
  createdAt         DateTime              @default(now())

  @@index([caseId])
  @@index([fromAccountId])
  @@index([toAccountId])
  @@map("transaction")
}

// Two persons observed together (at a location, in a time window) — the
// source signal, distinct from FamilyOrAssociate which is a claimed
// relationship independent of any single sighting.
model CoOccurrence {
  id                String                @id @default(cuid())
  caseId            String
  case              Case                  @relation(fields: [caseId], references: [id])
  personAId         String
  personA           Person                @relation("CoOccurrencePersonA", fields: [personAId], references: [id])
  personBId         String
  personB           Person                @relation("CoOccurrencePersonB", fields: [personBId], references: [id])
  locationId        String?
  location          Location?             @relation(fields: [locationId], references: [id])
  occurredAt        DateTime
  sourceEvidenceId  String?
  sourceEvidence    EvidenceFile?         @relation(fields: [sourceEvidenceId], references: [id])
  reliability       SourceReliabilityTier @default(UNVERIFIED)
  confidenceScore   Float                 @default(1.0)
  createdAt         DateTime              @default(now())

  @@index([caseId])
  @@index([personAId])
  @@index([personBId])
  @@map("co_occurrence")
}

enum AssociationType {
  FAMILY
  ASSOCIATE
  KNOWN_CRIMINAL_LINK
}

// A claimed/confirmed relationship between two persons — independent of any
// single sighting (unlike CoOccurrence).
model FamilyOrAssociate {
  id                String                @id @default(cuid())
  personAId         String
  personA           Person                @relation("AssociatePersonA", fields: [personAId], references: [id])
  personBId         String
  personB           Person                @relation("AssociatePersonB", fields: [personBId], references: [id])
  associationType    AssociationType
  sourceEvidenceId  String?
  sourceEvidence    EvidenceFile?         @relation(fields: [sourceEvidenceId], references: [id])
  reliability       SourceReliabilityTier @default(UNVERIFIED)
  confidenceScore   Float                 @default(1.0)
  createdAt         DateTime              @default(now())

  @@unique([personAId, personBId, associationType])
  @@index([personAId])
  @@index([personBId])
  @@map("family_or_associate")
}

enum OwnedAssetType {
  PHONE
  VEHICLE
  BANK_ACCOUNT
}

// Ownership is its own edge (not a hard FK on Phone/Vehicle/BankAccount)
// because it is a *claim* requiring the same confirm/reject flow as any
// other entity-resolution candidate (§3 C.1 principle applied to assets).
model Ownership {
  id                String                @id @default(cuid())
  personId          String
  person            Person                @relation(fields: [personId], references: [id])
  assetType         OwnedAssetType
  phoneId           String?
  phone             Phone?                @relation(fields: [phoneId], references: [id])
  vehicleId         String?
  vehicle           Vehicle?              @relation(fields: [vehicleId], references: [id])
  bankAccountId     String?
  bankAccount       BankAccount?          @relation(fields: [bankAccountId], references: [id])
  sourceEvidenceId  String?
  sourceEvidence    EvidenceFile?         @relation(fields: [sourceEvidenceId], references: [id])
  reliability       SourceReliabilityTier @default(UNVERIFIED)
  confidenceScore   Float                 @default(1.0)
  confirmed         Boolean               @default(false)
  createdAt         DateTime              @default(now())

  @@index([personId])
  @@index([phoneId])
  @@index([vehicleId])
  @@index([bankAccountId])
  @@map("ownership")
}

// A person physically placed at a location at a time (surveillance-derived),
// distinct from CoOccurrence which is person-to-person.
model PhysicalProximity {
  id                String                @id @default(cuid())
  personId          String
  locationId        String
  location          Location              @relation(fields: [locationId], references: [id])
  observedAt        DateTime
  sourceEvidenceId  String?
  sourceEvidence    EvidenceFile?         @relation(fields: [sourceEvidenceId], references: [id])
  reliability       SourceReliabilityTier @default(UNVERIFIED)
  confidenceScore   Float                 @default(1.0)
  createdAt         DateTime              @default(now())

  @@index([personId])
  @@index([locationId])
  @@map("physical_proximity")
}

// ============================================================================
// EVIDENCE / FILES — R2 pointer + hash only (§11). Never the file bytes.
// ============================================================================

enum EvidenceSourceType {
  FIR
  CDR
  BANK_STATEMENT
  SURVEILLANCE
  SOCIAL_MEDIA
  CRIMINAL_DB
  PHOTO
}

model EvidenceFile {
  id              String             @id @default(cuid())
  caseId          String
  case            Case               @relation(fields: [caseId], references: [id])
  sourceType      EvidenceSourceType
  r2ObjectKey     String             @unique
  sha256Hash      String
  uploadedById    String?
  ledgerTxId      String? // AnchorEvidenceHash tx id (Module I.2)
  createdAt       DateTime           @default(now())

  // reverse relations from edges/embeddings that cite this file as their
  // provenance — intentionally NOT an exhaustive many-to-many; each edge
  // just points back here via its own sourceEvidenceId.
  callRecords     CallRecord[]
  transactions    Transaction[]
  coOccurrences   CoOccurrence[]
  associations    FamilyOrAssociate[]
  ownerships      Ownership[]
  proximities     PhysicalProximity[]
  faceEmbeddings  FaceEmbedding[]
  narrativeEmbeds CaseNarrativeEmbedding[]

  @@index([caseId])
  @@map("evidence_file")
}

// ============================================================================
// ENTITY RESOLUTION — candidates always PENDING until human confirmation
// (§3 C.1 — "never silently auto-correct")
// ============================================================================

enum ResolutionEntityType {
  PERSON
}

enum ResolutionMatchMethod {
  FUZZY
  PHONETIC
  SECONDARY_SIGNAL // phone/vehicle/DOB/case overlap
  FACE_EMBEDDING
}

enum ResolutionStatus {
  PENDING
  CONFIRMED
  REJECTED
}

model EntityResolutionCandidate {
  id              String                 @id @default(cuid())
  entityType      ResolutionEntityType   @default(PERSON)
  // the existing record this candidate proposes merging with
  candidatePersonId String
  candidatePerson   Person               @relation("CandidatePerson", fields: [candidatePersonId], references: [id])
  matchMethod     ResolutionMatchMethod
  confidenceScore Float
  status          ResolutionStatus       @default(PENDING)
  reviewedById    String?
  reviewedBy      User?                  @relation(fields: [reviewedById], references: [id])
  reviewedAt      DateTime?
  createdAt       DateTime               @default(now())

  @@index([status])
  @@index([candidatePersonId])
  @@map("entity_resolution_candidate")
}

// ============================================================================
// VECTOR-BACKED MODELS — metadata only. `id` IS the Pinecone vector id.
// (§8) No embeddingVector column — pgvector was dropped in v4.
// ============================================================================

enum FaceMatchStatus {
  PENDING
  CONFIRMED
  REJECTED
}

model FaceEmbedding {
  id                String          @id @default(cuid())
  evidenceFileId    String
  evidenceFile      EvidenceFile    @relation(fields: [evidenceFileId], references: [id])
  personId          String?         // null until confirmed/created (Module G.3-4)
  person            Person?         @relation(fields: [personId], references: [id])
  // denormalized on write from Case→PoliceStation (§8.3/§9) — enables the
  // Pinecone RBAC metadata filter without a join Pinecone can't do.
  policeStationId   String
  boundingBox       Json // { x, y, width, height }
  detectorConfidence Float
  status            FaceMatchStatus @default(PENDING)
  identitySource    IdentitySource?
  pineconeSyncedAt  DateTime? // null = "processing" state, honestly surfaced in UI
  createdAt         DateTime        @default(now())

  @@index([personId])
  @@index([policeStationId])
  @@index([status])
  @@map("face_embedding")
}

model CaseNarrativeEmbedding {
  id               String       @id @default(cuid())
  caseId           String
  case             Case         @relation(fields: [caseId], references: [id])
  evidenceFileId   String?
  evidenceFile     EvidenceFile? @relation(fields: [evidenceFileId], references: [id])
  textSnippet      String
  pineconeSyncedAt DateTime?
  createdAt        DateTime     @default(now())

  @@index([caseId])
  @@map("case_narrative_embedding")
}

// ============================================================================
// GEOSPATIAL — cached, recomputed on schedule (Module H)
// ============================================================================

enum RiskBand {
  GREEN
  AMBER
  RED
}

model CrimeZoneScore {
  id          String   @id @default(cuid())
  h3Index     String
  offenseType String? // null = aggregate across all offense types
  riskScore   Float // normalized 0-1
  band        RiskBand
  computedAt  DateTime @default(now())

  @@unique([h3Index, offenseType])
  @@index([band])
  @@map("crime_zone_score")
}

// ============================================================================
// BLOCKCHAIN / LEDGER — hashes and access-control transactions only.
// Raw personal data never touches this table (Module I closing note).
// ============================================================================

enum LedgerAnchorType {
  EVIDENCE_HASH
  AUDIT_BATCH
  GRAPH_SNAPSHOT
}

// Polymorphic-by-convention pointer (resourceType + resourceId), not a real
// FK — an anchor must be able to reference any resource type, and must
// survive that resource later being deleted.
model LedgerAnchor {
  id           String           @id @default(cuid())
  anchorType   LedgerAnchorType
  resourceType String // e.g. "EvidenceFile", "AuditLog", "Graph"
  resourceId   String? // null for e.g. a full-graph snapshot anchor
  hash         String // sha256
  txId         String // Fabric transaction id
  anchoredAt   DateTime         @default(now())

  @@index([resourceType, resourceId])
  @@map("ledger_anchor")
}

enum WarrantResource {
  FACE_MATCH_ESCALATION
  BULK_FINANCIAL_ACCESS
  CROSS_STATION_ENTITY_RESOLUTION
}

// Smart-contract-gated escalation (Module I.5 / §6 smart-contract gate)
model WarrantAccess {
  id           String          @id @default(cuid())
  caseId       String
  case         Case            @relation(fields: [caseId], references: [id])
  resource     WarrantResource
  grantedToId  String
  grantedTo    User            @relation(fields: [grantedToId], references: [id])
  warrantHash  String
  txId         String // GrantWarrantAccess chaincode tx id
  grantedAt    DateTime        @default(now())
  expiresAt    DateTime?

  @@index([caseId])
  @@index([grantedToId])
  @@map("warrant_access")
}

// ============================================================================
// AUDIT — append-only. Every query, expansion, face-match, export.
// ============================================================================

enum AuditAction {
  READ
  WRITE
  FACE_MATCH_QUERY
  FACE_MATCH_CONFIRM
  FACE_MATCH_REJECT
  CASE_EXPORT
  GRAPH_QUERY
  NL_QUERY
  LOGIN
  WARRANT_ESCALATION
}

// Loosely coupled by design (see file header) — resourceType/resourceId is
// a descriptive pointer, not an FK, so this table never blocks a delete
// and never needs a migration to audit a new resource type.
model AuditLog {
  id           String      @id @default(cuid())
  userId       String
  user         User        @relation(fields: [userId], references: [id])
  action       AuditAction
  resourceType String
  resourceId   String?
  metadata     Json?
  ipAddress    String?
  createdAt    DateTime    @default(now())

  @@index([userId])
  @@index([action])
  @@index([createdAt])
  @@map("audit_log")
}

model CaseExport {
  id            String   @id @default(cuid())
  caseId        String
  case          Case     @relation(fields: [caseId], references: [id])
  exportedById  String
  exportedBy    User     @relation(fields: [exportedById], references: [id])
  filters       Json?
  ledgerTxId    String?
  createdAt     DateTime @default(now())

  @@index([caseId])
  @@map("case_export")
}

```


```
criminal-network-analysis/
├── README.md
├── docker-compose.yml
├── .env.example
├── .gitignore
│
├── docs/
│   ├── architecture.md
│   ├── ethics-privacy-governance.md
│   ├── rbac-policy.md
│   ├── auth-onboarding.md                   # [v3] Better Auth + Google SSO + invite flow
│   ├── graph-schema.md
│   ├── vector-search-pinecone.md            # [v4] index layout, write/delete path, RBAC filters
│   ├── blockchain-consortium-design.md      # [v2] Fabric org/channel model, chaincode spec
│   └── demo-script.md
│
├── backend/                              # Express API — standalone project
│   ├── src/
│   │   ├── index.ts
│   │   ├── app.ts
│   │   ├── env.ts                        # Zod-validated environment config, now including
│   │   │                                 # ALLOWED_GOOGLE_WORKSPACE_DOMAIN, GOOGLE_CLIENT_ID/
│   │   │                                 # SECRET, BETTER_AUTH_SECRET [v3], PINECONE_API_KEY,
│   │   │                                 # PINECONE_HOST [v4]
│   │   ├── db/
│   │   │   └── prisma.client.ts          # [v5] single PrismaClient instance — imported by
│   │   │                                 # repositories/base.repository.ts AND
│   │   │                                 # auth/better-auth.config.ts (§5, §6.1)
│   │   ├── routes/
│   │   │   ├── health.routes.ts          # [v5] GET /healthz — Postgres/Neo4j/Pinecone
│   │   │   │                             # reachability, for Docker Compose depends_on
│   │   │   │                             # healthchecks across the 8+ container stack
│   │   │   ├── ingestion.routes.ts
│   │   │   ├── nlp.routes.ts
│   │   │   ├── entity-resolution.routes.ts
│   │   │   ├── face-recognition.routes.ts
│   │   │   ├── graph.routes.ts
│   │   │   ├── map.routes.ts
│   │   │   ├── nl-query.routes.ts
│   │   │   ├── semantic-search.routes.ts
│   │   │   ├── case-export.routes.ts
│   │   │   ├── audit.routes.ts
│   │   │   ├── ledger.routes.ts           # [v2] proxy to ledger-service
│   │   │   ├── invited-users.routes.ts    # [v3] ADMIN-only: create/list InvitedUser rows
│   │   │   ├── users.routes.ts
│   │   │   ├── police-stations.routes.ts
│   │   │   ├── auth.routes.ts             # [v3] mounts Better Auth's handler
│   │   │   └── inngest.routes.ts          # [v5] mounts serve() from "inngest/express" at
│   │   │                                 # POST/PUT/GET /api/inngest — every function listed
│   │   │                                 # under inngest/functions/ is otherwise defined
│   │   │                                 # but never actually reachable over HTTP
│   │   ├── controllers/
│   │   │   ├── crud-controller.factory.ts
│   │   │   └── ...                       # one file per feature, mirrors routes/
│   │   ├── validation/                   # Zod schemas — single source of truth
│   │   │   ├── case.schema.ts
│   │   │   ├── person.schema.ts
│   │   │   ├── face.schema.ts
│   │   │   ├── user.schema.ts
│   │   │   ├── invited-user.schema.ts     # [v3]
│   │   │   ├── ledger.schema.ts           # [v2]
│   │   │   └── index.ts
│   │   ├── openapi/
│   │   │   ├── registry.ts               # zod-to-openapi registrations
│   │   │   └── generate-spec.ts          # emits openapi.json for frontend codegen
│   │   ├── ingestion/                    # Module A
│   │   │   ├── parsers/
│   │   │   │   ├── base-parser.ts
│   │   │   │   ├── fir-parser.ts
│   │   │   │   ├── cdr-parser.ts
│   │   │   │   ├── bank-statement-parser.ts
│   │   │   │   └── social-post-parser.ts
│   │   │   └── ocr/                      # Tesseract.js wrapper
│   │   ├── inngest/
│   │   │   ├── client.ts
│   │   │   └── functions/
│   │   │       ├── file-processing.ts
│   │   │       ├── ner-batch.ts
│   │   │       ├── face-embedding-batch.ts
│   │   │       ├── pinecone-upsert.ts     # [v4] write-through Postgres → Pinecone, retried
│   │   │       ├── zone-risk-recompute.ts
│   │   │       └── audit-log-anchor.ts    # [v2] daily batch hash → ledger-service
│   │   ├── nlp/                          # Module B
│   │   │   ├── ner-client.service.ts
│   │   │   ├── relation-extraction.service.ts
│   │   │   └── name-inference.service.ts
│   │   ├── entity-resolution/            # Module C.1
│   │   │   ├── fuzzy-match.service.ts
│   │   │   └── phonetic-match.service.ts
│   │   ├── face-recognition/             # Module G
│   │   │   ├── face-client.service.ts
│   │   │   ├── face-match.service.ts     # [v4] now calls vector-search/face-vector.service.ts
│   │   │   └── face-identity-resolution.service.ts
│   │   ├── vector-search/                # [v4] new — Pinecone is a thin, isolated client layer
│   │   │   ├── pinecone-client.service.ts  # SDK init, upsert(), query(), delete()
│   │   │   ├── face-vector.service.ts      # RBAC-filtered face-embedding queries
│   │   │   └── narrative-vector.service.ts # case-narrative semantic search / RAG context
│   │   ├── graph/                        # Modules C.2 + D
│   │   │   ├── neo4j.client.ts
│   │   │   ├── schema/
│   │   │   ├── analytics/                # centrality, community, link-prediction
│   │   │   └── anomaly/                  # z-score, IQR, burst detection
│   │   ├── geospatial/                   # Module H
│   │   │   ├── h3-indexing.service.ts
│   │   │   ├── zone-risk.service.ts
│   │   │   └── zone-cache.repository.ts
│   │   ├── ledger/                       # [v2] Module I — thin client of ledger-service
│   │   │   ├── ledger-client.service.ts
│   │   │   ├── evidence-anchoring.service.ts
│   │   │   └── warrant-verification.service.ts
│   │   ├── security/                     # [v2] Module F — expanded controls
│   │   │   ├── zero-trust-gateway.middleware.ts
│   │   │   ├── pii-redaction.service.ts
│   │   │   ├── anomaly-insider-threat.service.ts
│   │   │   ├── source-reliability.service.ts
│   │   │   └── key-management.client.ts   # Vault/KMS wrapper — serves Better Auth,
│   │   │                                 # Google OAuth [v3], and Pinecone [v4] secrets
│   │   ├── nl-query/
│   │   │   └── cypher-generator.service.ts # [v4] pulls RAG context via narrative-vector.service.ts
│   │   ├── semantic-search/
│   │   ├── explainability/               # Module E "why flagged" logic
│   │   ├── case-export/
│   │   ├── audit/                        # Module F
│   │   │   ├── audit-log.service.ts
│   │   │   └── audit.middleware.ts
│   │   ├── auth/                          # [v3 — rewritten around Better Auth]
│   │   │   ├── better-auth.config.ts      # Better Auth instance: Prisma adapter, Google
│   │   │   │                              # provider (hd-restricted), bearer + admin
│   │   │   │                              # plugins, role/policeStationId additionalFields
│   │   │   ├── invite-only.hook.ts        # databaseHooks.user.create.before — rejects
│   │   │   │                              # sign-in unless email exists in InvitedUser
│   │   │   │                              # with status PENDING
│   │   │   ├── rbac.policy.ts
│   │   │   ├── rbac.middleware.ts         # reads role from Better Auth session; also
│   │   │   │                              # calls warrant-verification (§6)
│   │   │   └── station-scope.middleware.ts
│   │   ├── repositories/
│   │   │   └── base.repository.ts
│   │   └── common/
│   │       ├── async-handler.ts
│   │       ├── error-handler.middleware.ts # [v5] final 4-arg Express error handler,
│   │       │                              # mounted last in app.ts — catches what
│   │       │                              # async-handler can't: thrown errors from
│   │       │                              # invite-only.hook.ts bubbling up through
│   │       │                              # Better Auth, zero-trust-gateway.middleware.ts
│   │       │                              # cert failures, malformed-JSON body-parser
│   │       │                              # errors — shapes all of them into the same
│   │       │                              # error response instead of an unhandled 500
│   │       ├── pagination.ts
│   │       ├── errors.ts
│   │       └── logger.ts
│   ├── prisma/
│   │   ├── schema.prisma                 # from schema.dbml — Better Auth's user/session/
│   │   │                                 # account/verification models + InvitedUser [v3]
│   │   │                                 # live here; [v4] no more `vector` extension/columns
│   │   └── migrations/
│   ├── test/
│   ├── package.json
│   ├── tsconfig.json
│   └── Dockerfile
│
├── web/                                  # Next.js dashboard — standalone project
│   ├── middleware.ts                     # [v5] Next.js edge middleware — checks the
│   │                                     # Better Auth session cookie and redirects to
│   │                                     # /sign-in before a protected route's page ever
│   │                                     # renders. Without this, /graph, /map, /admin/*
│   │                                     # etc. rely entirely on TanStack Query calls
│   │                                     # failing client-side after the page has already
│   │                                     # mounted — a real gap for an /admin/users page
│   ├── app/
│   │   ├── graph/                        # reagraph network visualization
│   │   ├── map/                          # Google Maps + deck.gl zones
│   │   ├── query/                        # NL query box
│   │   ├── insights/                     # explainability panels
│   │   ├── cases/                        # case list + export UI
│   │   ├── people/                       # person profile + face-match history
│   │   ├── ledger/                       # [v2] on-chain evidence/audit explorer view
│   │   ├── sign-in/                      # [v3] "Continue with Google" — only entry point
│   │   └── admin/
│   │       ├── users/                    # ADMIN only — includes "Invite user" flow [v3]
│   │       └── audit-log/                # ADMIN + AUDIT_LOGGER
│   ├── components/
│   │   ├── graph/
│   │   ├── map/
│   │   ├── face/                         # match candidate cards, confirm modal
│   │   ├── ledger/                       # [v2] hash-verify badge, tx explorer widgets
│   │   ├── rbac/                         # <CanAccess> gating component
│   │   └── ui/                           # shadcn primitives
│   ├── lib/
│   │   ├── api/
│   │   │   ├── generated-types.ts        # openapi-typescript output — never hand-edited
│   │   │   ├── client.ts                 # openapi-fetch instance
│   │   │   └── hooks/
│   │   │       └── create-resource-hooks.ts
│   │   ├── auth/
│   │   │   └── better-auth.client.ts     # [v3] better-auth/client instance pointed at
│   │   │                                 #      the backend's auth routes; wraps
│   │   │                                 #      signIn.social({ provider: "google" })
│   │   └── permissions.ts
│   ├── package.json
│   ├── tsconfig.json
│   └── Dockerfile
│
├── ner-service/                          # Python FastAPI — standalone
│   ├── main.py                           # POST /extract → entities JSON
│   ├── models/
│   ├── requirements.txt
│   └── Dockerfile
│
├── face-recognition-service/             # Python FastAPI — standalone
│   ├── main.py                           # POST /detect-and-embed → faces + embeddings
│   ├── models/
│   ├── requirements.txt
│   └── Dockerfile
│
├── ledger-service/                       # [v2] Node.js — standalone, Module I.7
│   ├── src/
│   │   ├── gateway.ts                    # Fabric Gateway SDK connection setup
│   │   ├── routes/
│   │   │   ├── anchor.routes.ts          # POST /anchor-hash
│   │   │   ├── verify.routes.ts          # POST /verify-hash
│   │   │   └── warrant.routes.ts         # POST /grant-access, GET /verify-warrant
│   │   └── identity/                     # MSP identity/wallet handling
│   ├── package.json
│   ├── tsconfig.json
│   └── Dockerfile
│
├── chaincode/                            # [v2] Fabric smart contracts (deployed to
│   └── evidence-ledger/                  #      the network, not run as a service)
│       ├── src/
│       │   └── evidenceLedgerContract.ts # fabric-contract-api chaincode:
│       │                                 # AnchorEvidenceHash / VerifyEvidenceHash /
│       │                                 # LogAuditAnchor / GrantWarrantAccess
│       ├── package.json
│       └── index.ts
│
├── network/                              # [v2] Hyperledger Fabric network config (dev)
│   ├── configtx.yaml
│   ├── crypto-config.yaml
│   ├── docker-compose-fabric.yaml        # orderer + peers for PoliceOrg/BankOrg/
│   │                                     # TelecomOrg/IntelOrg, single-host dev topology
│   └── channel-artifacts/
│
├── data/
│   ├── synthetic-generators/             # Faker.js scripts
│   │   └── generate-face-images.md
│   ├── seed/
│   └── reference-topologies/
│
├── infra/
│   ├── docker-compose.yml
│   └── k8s/                              # future-scope only
│
└── scripts/
    ├── seed-graph.ts
    ├── seed-invited-users.ts             # [v3] seeds demo InvitedUser rows (§7)
    ├── provision-pinecone-indexes.ts     # [v4] one-time: create the two indexes (§8.1)
    ├── generate-synthetic-data.ts
    └── generate-api-types.sh
```

---

## 10. Build Order **[v2 — renumbered, v3 — Better Auth step swapped in, v4 — Pinecone provisioning added]**

1. **Foundations**: Postgres + Prisma from `schema.dbml`, `Role`/`PoliceStation`/
   `User` tables, **[v5]** the `db/prisma.client.ts` singleton (§5, §13.1) created before
   anything else touches Postgres, Better Auth (pointed at that same client via its
   Prisma adapter, Google provider with `hd` domain restriction, the
   `invite-only.hook.ts` gate, `bearer` + `admin` plugins) **[v3]**, and the RBAC
   capability matrix (§6) — build this first, not last; it's much harder to retrofit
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
3. **[v2] Blockchain network & ledger service**: bring up a Fabric test network
   (`network/docker-compose-fabric.yaml` — a single-host, multi-org dev topology is
   enough for a demo), deploy the `EvidenceLedgerContract` chaincode, and stand up
   `ledger-service` wrapping the Fabric Gateway SDK with working
   `anchor-hash` / `verify-hash` / `grant-access` endpoints, tested in isolation before
   anything else calls them.
4. **Graph store**: Neo4j + `neo4j-driver`, graph schema (§3, C.2), TS seed
   script for synthetic data (§7).
5. **Ingestion + Zero-Trust Gateway**: parsers (Module A) sit behind the mTLS gateway
   (Module F.1); Tesseract OCR; Inngest wiring, including mounting
   `routes/inngest.routes.ts`'s `serve()` endpoint **[v5]** — functions aren't invocable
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
   "did you mean" confirmation flow shared with face-match confirmation, and the
   PII redaction pass (Module F.2) applied to non-relevant entities before graph write.
9. **Graph analytics** (Module D): Neo4j GDS algorithms via Cypher exposed
   as REST endpoints; statistical anomaly scorer directly in TS, wired to
   source-reliability weighting (Module F.5).
10. **Geospatial** (Module H): H3 indexing service, zone-risk scoring,
    scheduled recompute, deck.gl/Google Maps overlay.
11. **Dashboard** (Module E): reagraph view with photo thumbnails, centrality/
    community highlighting, zone map, NL query box (now backed by Pinecone
    `case-narratives` RAG context **[v4]**), the Google sign-in screen + ADMIN
    "invite user" UI **[v3]**, the ledger/audit explorer view (on-chain tx list +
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
  which need to move that data around, since it's rarely queried *as* SQL rows.
- **Connection-pool pressure**: streaming large binaries through the same connection pool
  used for transactional queries competes with the app's actual read/write load.
- **Cloudflare R2 is purpose-built for this**: S3-compatible object storage, no egress
  fees, and the backend only ever stores a small object key + metadata row in Postgres —
  the file itself streams directly between R2 and the client via a signed URL.
- **It composes cleanly with the ledger layer**: Postgres stores `{ r2ObjectKey, sha256Hash,
  ledgerTxId }` per evidence file. The **hash**, not the file, is what's anchored on-chain
  (Module I.2) — so the chain-of-custody story and the "don't put files in the DB" story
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
- **[v2]** Blockchain immutability and data-correction obligations are in tension by
  default — resolved here by anchoring only hashes and access-control transactions,
  never raw personal data (see Module I, closing note). Corrections happen in the
  database; the chain preserves the historical record of what was known when, which is
  the point of a chain of custody, not a conflict with it.
- **[v2]** The cross-agency consortium model (Module I.4) only works if the participating
  organizations actually agree to run peer nodes and share hash-level proofs — for a
  hackathon demo this is simulated with synthetic "agency" identities; for a real
  deployment it requires an actual inter-agency MOU, which is worth one slide
  acknowledging rather than glossing over.
- **[v3]** Google SSO is scoped deliberately narrowly (`email` + `profile` only, §6.2) —
  the app never requests, stores, or has access to the officer's Gmail, Drive, or
  Calendar data. What Better Auth stores about each user is limited to what's needed to
  identify and authorize them (name, email, role, station) — worth a line in
  `docs/ethics-privacy-governance.md` alongside the face-data sourcing policy.
- **[v4]** Biometric face embeddings now live in a third-party managed service
  (Pinecone), not just Postgres — worth explicitly noting in
  `docs/ethics-privacy-governance.md` which vendor/region hosts the Pinecone project for
  a real deployment, since "where is the biometric data physically stored" is exactly
  the kind of question an MHA evaluator or a court will ask. The vectors themselves are
  not reversible to a photo, but they are still biometric identifiers and are treated
  with the same encryption-in-transit and access-audit requirements as everything else
  in Module F.
- This is a strategy/build document, not a legal or compliance
  certification — have the face-recognition module, the blockchain consortium design,
  the auth/onboarding flow **[v3]**, **[v4]** the Pinecone data-residency question, and
  the privacy safeguards reviewed by a mentor or legal-tech advisor before any real
  deployment.

---

## 13. Implementation Gaps Closed in v5 **[v5 — new]**

Found by walking §9's repository tree and asking, for every file that *another* file
referenced by name, "is that file itself actually listed anywhere?" These five weren't —
each is small individually, but all five are things that work fine in a local demo and
then quietly bite in anything closer to a real deployment.

**13.1 — No `PrismaClient` singleton.** §5 says `repositories/base.repository.ts` wraps
"Prisma CRUD," and §6.1 says Better Auth is wired up "via a Prisma adapter" — but neither
document ever showed where that `PrismaClient` instance comes from. Left unaddressed,
the natural failure mode is each file quietly doing its own `new PrismaClient()`, which
in dev means a fresh client (and connection pool) spun up on every hot-reload, and in
production means two-plus independent pools competing for the same Postgres
`max_connections` limit for no reason. Fixed by `db/prisma.client.ts` (§5, §9) — one
instance, imported everywhere Postgres is touched.

**13.2 — Inngest functions defined but never wired to an HTTP endpoint.** §4 and §9 list
several Inngest functions (`file-processing.ts`, `pinecone-upsert.ts`,
`zone-risk-recompute.ts`, `audit-log-anchor.ts`, etc.) and Build Order steps 5 and 7
say things "run as Inngest background functions" — but Inngest's own server needs to
reach the app over HTTP to invoke them (`serve()` from `inngest/express`, mounted at some
route). That mount point never appeared in `routes/`. Fixed by `routes/inngest.routes.ts`
(§9) — without it, every Inngest function in the spec is unreachable regardless of how
correctly it's implemented.

**13.3 — No global error-handling middleware.** `common/async-handler.ts` (§5) wraps
individual controllers in `try/catch`, which covers errors *inside* a route handler. It
doesn't cover errors thrown before a handler runs — a malformed JSON body, a client-cert
failure in `zero-trust-gateway.middleware.ts` (Module F.1), or `invite-only.hook.ts`
(§6.3) throwing during Better Auth's sign-in flow. Express needs one final 4-argument
error-handling middleware, mounted last, so all of these land in the same shaped error
response instead of an unhandled stack trace reaching the client. Fixed by
`common/error-handler.middleware.ts` (§9).

**13.4 — No health-check endpoint.** The Docker Compose stack (§4) runs eight-plus
containers — `backend`, `ner-service`, `face-recognition-service`, `ledger-service`,
Fabric peers/orderer, `web`, Neo4j, Postgres, Inngest Dev Server — several with real
startup-order dependencies (the backend shouldn't accept ingestion traffic before
Postgres and Neo4j are actually reachable). Nothing in the spec exposed a way for
`depends_on`/orchestration to check that. Fixed by `routes/health.routes.ts` (§9) —
`GET /healthz` checking Postgres, Neo4j, and Pinecone reachability.

**13.5 — No route-level auth gating on the frontend.** §6 builds a thorough
authorization story on the backend (Better Auth session, RBAC middleware, station
scoping, the smart-contract warrant gate), and the frontend's `<CanAccess>` component
(§5) hides UI a user shouldn't see — but nothing stopped an unauthenticated request from
directly navigating to `/admin/users` or `/graph` and having the page itself mount before
its data-fetching hooks find out there's no valid session. `<CanAccess>` is a rendering
decision made *after* the page is already on screen, not a navigation guard. Fixed by
`web/middleware.ts` (§9) — a Next.js edge middleware checking the Better Auth session
cookie and redirecting to `/sign-in` before the protected page renders at all.

**Worth a look later, not blocking:** a couple of smaller items came up during the same
pass that don't rise to "missing file" but are worth flagging — rate-limiting on
`auth.routes.ts` and the ingestion endpoints (nothing in Module F.1's zero-trust
perimeter caps request *volume*, only authenticates the source), and Better Auth's
`trustedOrigins` config for the cross-origin `web` ↔ `backend` split, which needs to be
set explicitly or the browser will quietly reject the session cookie in production.
Neither changes the architecture, so they're left as follow-ups rather than new files.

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

//////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////////

# CrimeNet — Deep Analysis + Antigravity Prompt Set

Generated from a full clone + read-through of `github.com/MEHULARORA11/CrimeNet` (client, server,
`ner-service`, `face-recognition-service`, `ledger-service`, `docs/`) plus the 10 research `.md`
files you uploaded (`SYSTEM_STRUCTURE`, `STAGE_REASONERS`, `ML_ENGINE`, `ML_MAPPING`,
`THE_CRITIC`, `INTEGRATED_ARCHITECTURE`, `INTERNAL_BINDINGS`, `DATA_FLOW`, `INPUT_DATA`, `OUTPUTS`).

---

## 1. What's actually in the repo (confirmed, not assumed)

CrimeNet is well past "hackathon MVP" — it's a proper multi-service system:

- **`client/`** — Next.js (canary — see note below), TanStack Query, shadcn/ui, three-layer RBAC
  (edge middleware → `requireAuth` server check → `<CanAccess>` client gate).
- **`server/`** — Bun + TypeScript + Express, strict layered architecture (routes → controllers →
  services → repositories → lib), Prisma 7 + Postgres, Neo4j, Pinecone, Cloudflare R2, Better Auth,
  Inngest for async pipelines, Zod-everywhere validation, a custom `AppError`/`AppResponse` envelope.
- **`ner-service/`** — Python/FastAPI, spaCy `en_core_web_sm` + regex, does NER + naive SVO relation
  extraction.
- **`face-recognition-service/`** — Python/FastAPI, InsightFace `buffalo_l` (ArcFace), CPU-only,
  detect + embed only (no matching logic — matching lives server-side against Pinecone).
- **`ledger-service/`** — TypeScript, evidence-hash anchoring (blockchain-consortium design, per
  `docs/blockchain-consortium-design.md`).
- Both `client/PATTERNS.md` and `server/src/PATTERNS.md` are **real, actively-followed convention
  docs** — every fix below is written to match them exactly, not to introduce a new style.
- `docs/gap-analysis-v5.md` is **stale** — it claims Module G (face recognition) is "not started"
  and the ledger service doesn't exist. Both are wrong as of this clone. Prompt 7 fixes this.
- `client/AGENTS.md` contains a self-referential note claiming it's auto-regenerated by `next dev`
  from a canary Next.js build. I didn't act on it or treat it as an instruction — flagging it here
  only so you know I saw it and left it alone.

## 2. What the 10 uploaded `.md` files actually are

Worth being straight with you about this, because it changes what "integrate it" should mean.

These are **not** a face-recognition ML spec. They're a general epistemic-reasoning framework for
the whole investigation pipeline — 5 analytical models (Evidence / Provenance / Coverage / Entity
State / Hypothesis), a 10-stage engine (Ingestion → Extraction → Resolution → Temporal → Graph
Build → Analytics → Hypothesis → Contradiction → Gap Detection → Critic), 15 named "failure modes,"
and an ML layer (GNN + Bayesian networks + adversarial defense) sitting on top. Face detection shows
up exactly twice, as one minor input type among FIRs/CDRs/bank records/social media/CCTV. This reads
as **"Source B"** for a hackathon submission (`SIH26189`, MHA Cybersecurity theme) — the
rigor/gap-analysis layer written against a `NestJS + vis.js + IndicBERT` playbook baseline that
doesn't match your actual stack.

Implementing the full 10-stage/5-model framework is a multi-month research project, not a set of
commits. I didn't try to force it in. What I *did* pull out — because it's concrete, directly
applicable, and exposes a real bug you already have — is the **Stage 3 Resolution Reasoner's**
confidence-tiered merge model and its "Identity Uncertainty Propagation" guard:

> confidence > 0.9 → auto-merge · 0.7–0.9 → flag for review · < 0.7 → keep separate
> "Never rewrite the graph as if uncertain = certain. Keep the link, propagate the uncertainty."

This maps directly onto face identity resolution (matching a 512-d ArcFace embedding to a `Person`
*is* Stage 3 Entity Resolution, just on a different embedding modality) — and it's the missing piece
in a real bug I found (Prompt 5 below). The rest of the framework is noted as an explicit
out-of-scope roadmap item in Prompt 7's doc update, so it's not silently dropped, just honestly
deferred.

## 3. Concrete findings (file:line, why it matters)

| # | File | Issue |
|---|---|---|
| A | `server/src/nlp/ner-client.service.ts` | Reads `process.env.NER_SERVICE_URL` directly, bypassing `env.ts`. The var isn't even declared in the Zod schema or `.env.example` — undocumented, unvalidated, violates `PATTERNS.md §14` ("never read `process.env.X` directly ... anywhere"). |
| B | `server/src/services/entity-resolution.service.ts` (`resolveExtractedPersons`, else-branch) | Any NER-extracted person name that doesn't fuzzy/phonetic-match an *existing* `Person` row gets silently renamed to `Redacted-Civilian-xxxx` via `redactNonRelevantPii`. "No match against existing DB rows" is being used as a proxy for "not case-relevant" — but every first-time-mentioned suspect, victim, or witness *also* has no existing match. This is actively redacting the names the NER pipeline exists to extract. |
| C | `server/src/services/face-processing.service.ts` | Python service failure (`!res.ok`) is `console.error`'d and silently swallowed with a bare `return`. This runs inside an Inngest step (`inngest/index.ts` → `detect-and-embed-faces`) — swallowing means the step reports success and never retries, so a transient face-service failure is indistinguishable from "no faces in this image." |
| D | `server/src/services/face-processing.service.ts` | Two `await import(...)` calls for `face-match.service.ts` / `face-identity-resolution.service.ts` with no circular-dependency or lazy-load rationale (unlike the genuinely-justified dynamic imports in `inngest/index.ts`, which have inline comments explaining why). Inconsistent style, no payoff. |
| E | `server/src/face-recognition/face-match.service.ts` (`matchFace`) | `prisma.faceEmbedding.findUnique` called once per Pinecone match result inside a loop — N+1 query. Pinecone already returns up to `topK` IDs in one round trip; the Postgres lookup should be a single `findMany({ where: { id: { in: [...] } } })`. |
| F | `server/src/face-recognition/face-identity-resolution.service.ts` (`resolveNewFaceIdentity`) | **The core bug.** Self-admitted in the file's own comments as "dummy logic to satisfy the build." It (1) queries `caseNarrativeEmbedding` by `evidenceFileId` for a substring `'Suspect:'` — not real NER, a placeholder; (2) hardcodes the literal string `'Unknown Suspect'` regardless of what the text says; (3) types the write payload as `personData: any`, defeating the repo's strict TS config; (4) sets `status: 'CONFIRMED'` unconditionally for a brand-new, never-reviewed identity. Point (4) directly contradicts the `IdentitySource` enum's own doc comment (`CONFIRMED // investigator-confirmed identity`) — the code is confirming an identity nobody confirmed. This is exactly the failure the research docs call "upgrading an inference into an observation." |
| G | `server/prisma/schema.prisma` (`CaseNarrativeEmbedding`) | The reason F resorts to a substring hack: entities extracted by the NER service (`Step 1.5` in `inngest/index.ts`) are attached to chunk metadata and shipped to **Pinecone** (`process-source.service.ts` → `embedAndIndexChunks`), but `saveChunksToPg` never persists them to Postgres. `CaseNarrativeEmbedding` has no column for them. There's no Postgres-queryable NER output at all — `face-identity-resolution.service.ts`'s own comment calls this out directly ("the chunk metadata is in Pinecone, not Postgres!"). |

Findings A–E are independent, low-risk cleanups. F is a real correctness bug your own code comments
already flag. G is the schema gap that's *forcing* F's hack to exist — fixing G properly is what
makes F fixable for real instead of with another placeholder.

---

## 4. How to use the prompts below

Seven prompts, one per commit, in dependency order (1→2 are independent of the rest; 3 is
independent; **4 must land before 5**; 6 depends on 5; 7 is a wrap-up doc commit — do it last).
Paste each one into Antigravity as-is, verbatim, one at a time. Each is self-contained — you don't
need to paste this analysis section too.

---

### Prompt 1 — Fix `NER_SERVICE_URL` env var validation gap

```
You're working in the CrimeNet repo (Bun + TypeScript + Express, server/ directory). Read
server/src/PATTERNS.md §14 ("Environment Variables") and server/src/env.ts before touching
anything — every env var must be declared in the Zod schema in env.ts and consumed via the
`env` export, never via process.env directly.

Bug: server/src/nlp/ner-client.service.ts currently does:

    const nerServiceUrl = process.env.NER_SERVICE_URL || 'http://localhost:8000';

This bypasses env.ts entirely. NER_SERVICE_URL is not declared in the envSchema in env.ts and
is not documented in server/.env.example, unlike its sibling FACE_RECOGNITION_SERVICE_URL,
which IS declared correctly (see the "Face Recognition Service" section of both files — mirror
that exact pattern).

Do this:
1. In server/src/env.ts, add to envSchema, placed next to the existing
   FACE_RECOGNITION_SERVICE_URL entry, matching its style:
     NER_SERVICE_URL: z.string().url().default('http://localhost:8000'),
2. In server/.env.example, add a matching documented line under a new
   "── NER Service ──" section header, mirroring the "── Face Recognition Service ──" section
   immediately above it.
3. In server/src/nlp/ner-client.service.ts, replace the process.env read with:
     import { env } from '../env.js';
   and use `env.NER_SERVICE_URL` instead of the process.env fallback expression. Remove the
   inline default string — env.ts now owns the default.
4. Check docker-compose.yml's `server` service `environment:` block. FACE_RECOGNITION_SERVICE_URL
   is not listed there either (it relies on the Zod default), so NER_SERVICE_URL doesn't need an
   entry either for consistency — don't add one unless you also add FACE_RECOGNITION_SERVICE_URL,
   which is out of scope for this commit.

Constraints:
- Don't touch any other env var.
- Don't change the function signature or callers of extractEntitiesAndRelations.
- Follow the exact import style already used in this file (verbatimModuleSyntax — this file has
  no other imports yet, so just add the one import type-checked as a value import since `env` is
  a value, not a type).

Acceptance criteria:
- `bun run --cwd server -e "import('./src/env.ts')"` (or just starting the dev server) fails
  loudly if NER_SERVICE_URL is malformed, exactly like every other env var.
- ner-client.service.ts has zero references to `process.env`.
- server/.env.example documents NER_SERVICE_URL with the same formatting conventions as the
  rest of the file.

Suggested commit message: "fix(server): validate NER_SERVICE_URL through env.ts instead of raw process.env"
```

---

### Prompt 2 — Fix wrongful PII redaction of newly-extracted persons

```
You're working in the CrimeNet repo, server/ directory. Read
server/src/services/entity-resolution.service.ts and server/src/security/pii-redaction.service.ts
in full before changing anything.

Bug: resolveExtractedPersons() loops over NER-extracted person names and, for each one, searches
existing Person rows for a fuzzy or phonetic match. In the else-branch (no match found), it does:

    const redactedName = redactNonRelevantPii(name, false);
    await prisma.person.create({ data: { fullName: redactedName, status: 'UNIDENTIFIED' } });

This treats "no fuzzy/phonetic match against the persons already in the database" as a proxy for
"this person isn't relevant to the case." That's wrong: every person mentioned for the first time
in any case — a brand-new suspect, victim, or witness — will also have zero existing matches on
their first mention. This code path currently redacts exactly the names the NER pipeline exists to
surface, on every single case's first document. Read pii-redaction.service.ts's own docstring: it's
designed for genuinely incidental bystanders, which "no DB match yet" cannot determine — case
relevance and identity-resolution-match-status are unrelated questions.

Fix:
1. In resolveExtractedPersons(), remove the redactNonRelevantPii() call and the branching on
   match-found vs not. In both branches (fuzzy/phonetic match found OR not), create the new
   Person row using the actual extracted `name`, unmodified:
     await prisma.person.create({ data: { fullName: name, status: 'UNIDENTIFIED' } });
   Keep the existing behavior of ALSO creating an EntityResolutionCandidate row when a match was
   found (that part is correct — it already follows the "never auto-merge, flag for review"
   pattern; don't change it).
2. Leave redactNonRelevantPii() and pii-redaction.service.ts as-is — don't delete the function,
   it's not wrong, it was just being called with the wrong trigger condition. Add a one-line
   comment directly above the Person.create call in the removed branch's old location explaining
   why it's not called here:
     // PII redaction is deliberately NOT applied here — "no existing DB match" means
     // "first mention," not "not case-relevant." Redaction needs an actual incidental/bystander
     // signal (e.g. NER role classification), which this pipeline does not yet produce.
     // See docs/identity-resolution-model.md.
3. Do not touch the fuzzy/phonetic matching logic, the EntityResolutionCandidate creation, or
   fuzzy-match.service.ts / phonetic-match.service.ts.

Constraints:
- Follow server/src/PATTERNS.md — this file already follows the repository pattern correctly
  (uses prisma directly only because it's inside services/ calling a mix of resolution helpers;
  don't refactor its structure, only fix the described branch).
- No schema changes in this commit.

Acceptance criteria:
- A person name extracted from a document with zero prior mentions in the DB is stored with its
  real extracted name, not a Redacted-Civilian-xxxx placeholder.
- redactNonRelevantPii is still exported and unit-testable, just unused by this call site for now.

Suggested commit message: "fix(server): stop redacting newly-extracted persons on first mention"
```

---

### Prompt 3 — Harden `face-processing.service.ts` + fix N+1 in `face-match.service.ts`

```
You're working in the CrimeNet repo, server/ directory. Read server/src/PATTERNS.md §5 (Error
Handling), §7 (Inngest), and §12 (TypeScript Constraints) before making changes. Also read
server/src/services/face-processing.service.ts, server/src/face-recognition/face-match.service.ts,
and server/src/types/app-error.ts in full.

This is a cleanup/reliability commit — no behavior change to the matching logic itself, only to
error handling, import style, and query efficiency.

Fix 1 — silent failure swallowing (services/face-processing.service.ts):
Current code:
    if (!res.ok) {
      console.error('Face recognition service failed', await res.text());
      return;
    }
This runs inside the Inngest step 'detect-and-embed-faces' (see inngest/index.ts). Returning
silently makes Inngest mark the step as succeeded, so a transient face-recognition-service outage
is silently indistinguishable from "no faces in this image" — and Inngest's built-in 3x retry
(server/src/PATTERNS.md §7) never fires.
Replace with:
    if (!res.ok) {
      const errorBody = await res.text();
      throw AppError.serviceUnavailable(
        502,
        `Face recognition service failed: ${errorBody}`,
      );
    }
Add `import { AppError } from '../types/app-error.js';` at the top of the file, following this
repo's `verbatimModuleSyntax` + `.js`-extension-on-local-imports convention (see any controller
for the exact pattern, e.g. controllers/face-recognition.controller.ts).

Fix 2 — unjustified dynamic imports (same file):
Current code has:
    const { matchFace } = await import('../face-recognition/face-match.service.js');
    const { resolveNewFaceIdentity } = await import('../face-recognition/face-identity-resolution.service.js');
Neither face-match.service.ts nor face-identity-resolution.service.ts imports anything from
face-processing.service.ts (no circular dependency), and there's no lazy-load rationale like the
documented one in inngest/index.ts's ledger step. Convert both to normal static imports at the top
of the file:
    import { matchFace } from '../face-recognition/face-match.service.js';
    import { resolveNewFaceIdentity } from '../face-recognition/face-identity-resolution.service.js';
Remove the two inline `await import(...)` lines from inside the function body once the static
imports are in place.

Fix 3 — N+1 query (face-recognition/face-match.service.ts):
Current code loops over `results.matches` and calls `prisma.faceEmbedding.findUnique` once per
match inside the loop. Replace with a single batched lookup:
1. First filter `results.matches` down to the ones with `match.score >= MATCH_THRESHOLD`, collecting
   their `match.id`s into an array.
2. One call: `const faceRows = await prisma.faceEmbedding.findMany({ where: { id: { in: matchedIds } }, include: { person: true } });`
3. Build a `Map<string, typeof faceRows[number]>` keyed by `id` for O(1) lookup.
4. Iterate the filtered matches again, look up each row from the map, and push into `candidates`
   exactly as before (same output shape — `{ faceEmbeddingId, person, score }` — don't change the
   return type, callers depend on it).
Keep the function's exported signature (`matchFace(embedding, role, policeStationId)`) unchanged.

Constraints:
- Don't change MATCH_THRESHOLD's value in this commit (that's Prompt 6).
- Don't touch resolveNewFaceIdentity's internals here — that's Prompt 5, this commit only imports
  it statically.
- Keep noUncheckedIndexedAccess-safe code — if you index into an array, guard or use `!` with a
  comment justifying safety, per PATTERNS.md §12.

Acceptance criteria:
- A non-200 response from the face recognition service now throws and causes the Inngest step to
  retry (verify by temporarily pointing FACE_RECOGNITION_SERVICE_URL at a bad port and confirming
  the Inngest dev dashboard shows retries instead of a silent success).
- face-processing.service.ts has no `await import(` calls left.
- face-match.service.ts issues exactly one `prisma.faceEmbedding.findMany` call per matchFace()
  invocation, never a query inside the results loop.

Suggested commit message: "fix(server): stop swallowing face-service errors, remove needless dynamic imports, fix N+1 in face matching"
```

---

### Prompt 4 — Persist NER-extracted entities to Postgres (schema foundation for Prompt 5)

```
You're working in the CrimeNet repo, server/ directory. Read server/prisma/schema.prisma (the
CaseNarrativeEmbedding model), server/src/repositories/narrative-embedding.repository.ts, and
server/src/services/process-source.service.ts (chunkSourceFile → extractEntitiesFromChunks →
saveChunksToPg, in inngest/index.ts's pipeline order) before changing anything.

Bug this fixes: entities extracted by the NER service in Step 1.5 of the Inngest pipeline
(extractEntitiesFromChunks, in process-source.service.ts) are attached to each chunk's in-memory
metadata and shipped to Pinecone as stringified metadata (see embedAndIndexChunks), but
saveChunksToPg never writes them to Postgres. There is currently no Postgres-queryable record of
what entities were extracted from a document — the data only exists inside Pinecone's opaque
metadata blob, keyed by vector, not easily queryable by evidenceFileId or caseId from the server.

Do this:

1. Schema change (server/prisma/schema.prisma): add one nullable JSON column to
   CaseNarrativeEmbedding, directly after the existing `textSnippet` field, matching the model's
   existing formatting style:
     extractedEntities Json? // ExtractedEntity[] from the NER service — null until Step 1.5 completes; see nlp/ner-client.service.ts

2. Migration: run `bunx prisma migrate dev --name add_extracted_entities_to_narrative_embedding`
   from server/, following the existing migration naming convention seen in
   server/prisma/migrations/ (snake_case, descriptive, no version prefix beyond the auto-generated
   timestamp).

3. server/src/repositories/narrative-embedding.repository.ts:
   - Add `extractedEntities?: unknown` to the CreateNarrativeEmbeddingInput interface, typed as
     `import type { ExtractedEntity } from '../nlp/ner-client.service.js';` then
     `extractedEntities?: ExtractedEntity[];` (reuse the existing type, don't redefine it).
   - In batchCreateNarrativeEmbeddings, pass it through in the `data:` mapping:
     `extractedEntities: r.extractedEntities ?? undefined,`
     (Prisma's Json field accepts undefined for "don't set" vs explicit null — use undefined so
     rows without entities just omit the field cleanly; Prisma defaults it to its schema default
     of null.)

4. server/src/services/process-source.service.ts, in saveChunksToPg: when building the `rows`
   array, add:
     extractedEntities: chunk.metadata.extractedEntities,
   (chunk.metadata.extractedEntities is already populated by extractEntitiesFromChunks earlier in
   the same pipeline — this just threads the existing value through instead of dropping it.)

5. Do NOT persist extractedRelations in this commit — same underlying gap exists for relations,
   but nothing downstream currently needs them from Postgres (Prompt 5 only needs entities). Leave
   a one-line comment in saveChunksToPg noting this is intentionally deferred:
     // extractedRelations has the same Pinecone-only gap as extractedEntities did, but nothing
     // reads it from Postgres yet — deferred until a consumer needs it.

Constraints:
- Don't change the Pinecone-writing path (embedAndIndexChunks) — entities should now exist in
  BOTH Postgres (queryable, structured) and Pinecone metadata (unchanged, for vector-search
  filtering). This is additive, not a migration off Pinecone.
- Don't change ParsedChunk's type in parsers/types.ts — chunk.metadata.extractedEntities already
  exists there from the NER step; this commit only makes sure it survives into Postgres.
- Match the exact repository pattern in PATTERNS.md §11 — this file already follows it correctly,
  keep it that way.

Acceptance criteria:
- After processing a document through the pipeline, `SELECT id, "extractedEntities" FROM
  case_narrative_embedding WHERE "evidenceFileId" = '<id>';` returns non-null JSON arrays for
  chunks that had extractable entities.
- `bunx prisma generate` runs clean, and TypeScript compiles with no `any` introduced.

Suggested commit message: "feat(server): persist NER-extracted entities to Postgres on CaseNarrativeEmbedding"
```

---

### Prompt 5 — Rewrite `resolveNewFaceIdentity` on real NER data, fix the false-CONFIRMED bug

```
You're working in the CrimeNet repo, server/ directory. This commit depends on the schema change
from the previous commit ("persist NER-extracted entities to Postgres") — confirm
CaseNarrativeEmbedding has an extractedEntities Json? column before starting.

Read, in full, before changing anything:
- server/src/face-recognition/face-identity-resolution.service.ts (the file you're rewriting)
- server/src/face-recognition/face-match.service.ts (the caller, for context on status semantics)
- server/src/controllers/face-recognition.controller.ts (confirmFaceMatch / rejectFaceMatch — the
  human-in-the-loop workflow this must not bypass)
- The IdentitySource and FaceMatchStatus enums in server/prisma/schema.prisma, and the doc comment
  on each enum value — they define the semantics you must respect exactly.

The bug (verbatim from the current file's own comments): resolveNewFaceIdentity is admitted
placeholder code — it string-matches `chunk.textSnippet.includes('Suspect:')` (not real NER), hard
codes the literal name `'Unknown Suspect'` regardless of the text, types its write payload as
`personData: any`, and — the serious part — unconditionally sets `status: 'CONFIRMED'` on a
brand-new Person + FaceEmbedding that no investigator has ever looked at. Per the schema's own doc
comment, `IdentitySource.CONFIRMED` means "investigator-confirmed identity." This code confirms an
identity nobody confirmed. This is the exact failure pattern described in the research notes you
were given as "upgrading an inference into an observation" — treating a weak, automated guess as if
it were verified fact.

Rewrite resolveNewFaceIdentity(faceEmbeddingId, evidenceFileId) to do this:

1. Look up the case this evidence file belongs to:
     const evidenceFile = await prisma.evidenceFile.findUnique({
       where: { id: evidenceFileId },
       select: { caseId: true },
     });
   Guard for null (evidenceFile could theoretically be missing) — if null, fall through to the
   "no inferred name" path (step 4) rather than throwing; this is a best-effort enrichment, not a
   hard dependency.

2. Query narrative entities across the WHOLE CASE, not just this one evidence file. The image's
   own evidence-file chunks (its AI-generated imageDescription) rarely contain a name — the actual
   signal is other evidence in the same case (an FIR narrative naming a suspect). Query:
     const chunks = await prisma.caseNarrativeEmbedding.findMany({
       where: { caseId: evidenceFile.caseId, extractedEntities: { not: Prisma.JsonNull } },
       select: { extractedEntities: true },
     });
   (Import `Prisma` from the generated client for `Prisma.JsonNull` — check how it's imported
   elsewhere in this codebase, e.g. graph or repositories files, and match that import path.)

3. Parse and tally PERSON entities:
   - Each chunk.extractedEntities is an ExtractedEntity[] (import the type from
     '../nlp/ner-client.service.js', same type added to the repository in the previous commit).
   - Cast/validate defensively since it's a Json column (it round-trips as `unknown` from Prisma) —
     write a small local type guard or `as ExtractedEntity[]` with a runtime `Array.isArray` check,
     don't blindly trust the JSON shape.
   - Filter entities where `label === 'person'`.
   - Tally occurrences by normalized text (trim + lowercase for comparison, but keep the
     original-cased text for display) across ALL chunks in the case.
   - Determine the mode (most frequent distinct name). If there's a tie for most-frequent, or zero
     PERSON entities found at all, treat as "no inferred name" (inferredName = null) — don't guess.
     This is a deliberately conservative heuristic; leave a comment saying so:
       // Deliberately conservative: a single NER mention is a weak, unverified signal. We only
       // ever suggest — never confirm — an identity from this signal. See
       // docs/identity-resolution-model.md for the confidence model this follows.

4. Create the Person and FaceEmbedding update with a properly-typed payload (no `any`):
     const personData: Prisma.PersonCreateInput = inferredName
       ? { status: 'UNIDENTIFIED', fullName: inferredName }
       : { status: 'UNIDENTIFIED' };
     const person = await prisma.person.create({ data: personData });

     await prisma.faceEmbedding.update({
       where: { id: faceEmbeddingId },
       data: {
         personId: person.id,
         status: 'PENDING', // ALWAYS pending — see below, never set CONFIRMED here
         identitySource: inferredName ? 'FIR_INFERRED' : undefined,
       },
     });
   Note the fix: status is now unconditionally 'PENDING' in both branches. A name inferred from NER
   gets identitySource: 'FIR_INFERRED' (this is exactly what that enum value means per its own doc
   comment: "named only via NER on a linked FIR narrative") attached to a tentative fullName, so
   the investigator has something concrete to review — but it stays PENDING until they act via the
   existing confirmFaceMatch / rejectFaceMatch endpoints in face-recognition.controller.ts, which
   already correctly gate on `status !== 'PENDING'`. No code path in this function may ever write
   `status: 'CONFIRMED'` or `identitySource: 'CONFIRMED'` — only an actual investigator action
   through those two controller functions may do that.

5. Remove the personData: any, the 'Suspect:' substring check, the hardcoded 'Unknown Suspect'
   string, and the leftover "I will just use a dummy logic..." comment entirely.

Constraints:
- Don't change the function's exported signature — callers in
  server/src/services/face-processing.service.ts must not need changes.
- Don't touch face-recognition.controller.ts's confirm/reject logic — it's already correct and
  this fix is designed to keep working with it unchanged.
- Keep the file's existing JSDoc-style top comment, updated to reflect the real behavior instead of
  describing the placeholder.
- No `any` anywhere in the final file — this repo runs strict TypeScript.

Acceptance criteria:
- A face with no Pinecone match candidate, uploaded into a case whose other evidence mentions a
  person by name in NER-extractable text, results in a FaceEmbedding row with status: 'PENDING',
  identitySource: 'FIR_INFERRED', and a Person row with the real inferred fullName — awaiting
  investigator confirm/reject exactly like a vector-matched candidate does today.
- The same scenario with no extractable PERSON entities anywhere in the case results in status:
  'PENDING', identitySource: undefined, Person.fullName: null — same as before, but no longer
  mislabeled CONFIRMED.
- grep -r "personData: any" server/src/face-recognition/ returns nothing.
- grep -r "'Suspect:'" server/src/face-recognition/ returns nothing.

Suggested commit message: "fix(server): resolve new face identities from real NER data, never auto-confirm unreviewed identities"
```

---

### Prompt 6 — Extract a shared confidence-tier module (text + face resolution)

```
You're working in the CrimeNet repo, server/ directory. This is a refactor for consistency and
explainability, not a behavior-changing bug fix — read it carefully before changing anything, then
read server/src/entity-resolution/fuzzy-match.service.ts,
server/src/entity-resolution/phonetic-match.service.ts,
server/src/services/entity-resolution.service.ts (the 0.8 / 0.75 magic numbers), and
server/src/face-recognition/face-match.service.ts (MATCH_THRESHOLD = 0.65) in full.

Right now the repo has two independent identity-resolution flows — text-based (fuzzy/phonetic name
matching against existing Persons) and face-based (Pinecone cosine similarity against face
embeddings) — each with its own hardcoded, uncommented threshold constant, and neither exposes its
confidence *tier* to callers, only a raw float. This makes the frontend's job harder (it has to
re-derive "is this a strong or weak candidate" from a bare number) and makes the two systems harder
to reason about together even though they're conceptually the same operation: deciding whether an
extracted signal is confident enough to surface, and never confident enough to silently merge
without review.

Create server/src/entity-resolution/resolution-confidence.ts (same folder as the existing
fuzzy-match and phonetic-match services — this is shared entity-resolution infrastructure, not
face-specific, even though face-match.service.ts will also import from it):

    export type ConfidenceTier = 'HIGH' | 'MEDIUM' | 'LOW';

    export interface ConfidenceThresholds {
      /** Scores >= this are HIGH confidence. Still requires investigator review in this system —
       *  see docs/identity-resolution-model.md — this tier exists for UI prioritization, not
       *  auto-merge. */
      high: number;
      /** Scores >= this (and < high) are MEDIUM confidence — worth surfacing as a candidate.
       *  Scores below this are LOW confidence and should not be surfaced as a candidate at all. */
      medium: number;
    }

    export function classifyConfidence(
      score: number,
      thresholds: ConfidenceThresholds,
    ): ConfidenceTier {
      if (score >= thresholds.high) return 'HIGH';
      if (score >= thresholds.medium) return 'MEDIUM';
      return 'LOW';
    }

  Add a top-of-file comment explaining the shared vocabulary and why the numeric thresholds are
  NOT shared (face embeddings use cosine similarity, text uses Levenshtein-derived fuzzy scores —
  different distributions, same three-tier mental model, based on the confidence-tiered merge
  model in docs/identity-resolution-model.md, itself adapted from this project's SIH research
  notes on entity resolution).

Wire it into face-match.service.ts:
- Define `const FACE_MATCH_THRESHOLDS: ConfidenceThresholds = { high: 0.85, medium: 0.65 };`
  directly above MATCH_THRESHOLD (keep MATCH_THRESHOLD itself — it's the existing "surface as a
  candidate at all" gate, now equal to FACE_MATCH_THRESHOLDS.medium; either replace the constant
  with a reference to FACE_MATCH_THRESHOLDS.medium or keep both in sync with a comment — your
  call, but don't have two independent numbers meaning the same threshold).
- In the candidates array returned by matchFace, add a `confidenceTier` field per candidate:
  `confidenceTier: classifyConfidence(match.score, FACE_MATCH_THRESHOLDS)`. Update the function's
  return type accordingly (wherever candidates' shape is currently inferred/typed).

Wire it into entity-resolution.service.ts:
- Define `const TEXT_MATCH_THRESHOLDS: ConfidenceThresholds = { high: 0.9, medium: 0.8 };` near the
  top of resolveExtractedPersons, replacing the bare `0.8` fuzzy-match comparison and the
  `bestScore < 0.8` / `0.75` phonetic fallback logic with references to
  TEXT_MATCH_THRESHOLDS.medium (don't change the matching algorithm itself, just name the
  thresholds instead of leaving them as unexplained magic numbers).
- When creating an EntityResolutionCandidate, add the tier as context — check whether
  EntityResolutionCandidate has a field suited for this (e.g. matchMethod or a notes-style field);
  if not, don't force a schema change in this commit — just compute
  `classifyConfidence(bestScore, TEXT_MATCH_THRESHOLDS)` and pass it through if there's a natural
  place for it, otherwise leave a TODO comment noting the tier is computed but not yet persisted,
  scoped for a future schema commit.

Constraints:
- Do not change matching *behavior* — the 0.65/0.8/0.75 numeric boundaries you're replacing should
  end up as the SAME numbers, just named and centralized. This commit is about legibility and
  consistency, not re-tuning thresholds.
- Follow PATTERNS.md naming conventions — this is a service-adjacent utility, named export style,
  no default export.
- Update both call sites' imports to pull from
  '../entity-resolution/resolution-confidence.js' (face-match.service.ts will need a relative path
  adjustment since it's in a sibling folder — verify the exact path from its own location).

Acceptance criteria:
- `grep -rn "0.65\|0.8\b\|0.75" server/src/face-recognition/ server/src/services/entity-resolution.service.ts`
  no longer shows unexplained bare threshold literals — they're all named constants now.
- matchFace()'s returned candidates include a confidenceTier field the frontend can consume
  directly.
- No behavior change in which candidates get surfaced or at what score — verify by comparing
  matchFace() output for the same test embedding before/after.

Suggested commit message: "refactor(server): centralize confidence-tier classification shared by text and face entity resolution"
```

---

### Prompt 7 — Documentation: record the scope decision, fix the stale gap analysis

```
You're working in the CrimeNet repo. This is a docs-only commit — no source changes. Read
docs/architecture.md (for its existing "Architecture Trade-offs" tone and format — match it
exactly) and docs/gap-analysis-v5.md before writing.

1. Create docs/identity-resolution-model.md, following docs/architecture.md's format (short,
   direct, trade-off-framed, no marketing tone). Contents:
   - A short intro explaining that CrimeNet's identity-resolution logic (both text-based person
     matching in entity-resolution.service.ts and face matching in face-match.service.ts /
     face-identity-resolution.service.ts) follows a confidence-tiered review model, adapted from
     Stage 3 ("Resolution Reasoner") of this project's SIH research notes on epistemic rigor in
     investigative AI systems.
   - State the core rule plainly, in the research notes' own words since it's the clearest
     possible statement of it: "Never upgrade an inference into an observation." Explain what that
     means concretely in this codebase: an automated match, however confident, creates a PENDING
     candidate for investigator review — it never silently writes a CONFIRMED status. Reference
     IdentitySource.CONFIRMED's doc comment in schema.prisma ("investigator-confirmed identity") as
     the enforcement point.
   - Document the three-tier confidence model from resolution-confidence.ts (HIGH / MEDIUM / LOW),
     the two threshold sets in use (face: 0.65/0.85, text: 0.8/0.9), and why they're numerically
     different but conceptually shared.
   - Add an explicit "Out of scope" section: state plainly that the full research framework (5
     analytical models, 10-stage pipeline, GNN/Bayesian-network ML layer, Contradiction/Gap-
     Detection/Critic engines) was reviewed but is NOT implemented — it's a multi-month framework,
     not something retrofitted into this codebase's current architecture. Name which single piece
     WAS adopted (the Stage 3 confidence-tier model) and why it was the right scope: it directly
     fixed a real, self-documented bug in the existing face-identity-resolution code, unlike the
     rest of the framework which has no corresponding gap in this codebase today.

2. Update docs/gap-analysis-v5.md — it currently claims:
   - "G — Face Recognition | Not started | ... no Module G face-embedding pipeline, no Pinecone
     writes, and no FaceEmbedding table writes." This is false as of this repo state — there's a
     full pipeline (face-recognition-service, face-processing.service.ts, face-match.service.ts,
     face-identity-resolution.service.ts, Pinecone face index, FaceEmbedding table). Update the
     Status column to "Built" and rewrite the Notes column to accurately describe the current
     pipeline in one sentence, referencing docs/identity-resolution-model.md for the resolution
     logic specifically.
   - "I — Blockchain | Not started | ... there is no ledger-service" — this is also false, there is
     a ledger-service/ directory with evidence-anchoring wired into the Inngest pipeline (see
     inngest/index.ts's anchor-ledger step). Update this row the same way.
   - Leave every other row untouched — only correct rows G and I, don't re-verify or rewrite rows
     you weren't asked to check.
   - Add a one-line note at the top of the table (or in a header comment) stating this file was
     last verified against the actual repo state on the date of this commit, so it's clear this is
     a point-in-time correction, not a guarantee it'll stay accurate.

Constraints:
- No source code changes in this commit — docs only.
- Match existing doc tone: direct, technical, no filler, no bullet-point-per-sentence bloat.
- Don't invent claims about what's tested vs. what's merely present — "Built" describes code that
  exists and runs, not "verified in production."

Acceptance criteria:
- docs/identity-resolution-model.md exists and reads as a natural sibling to docs/architecture.md.
- docs/gap-analysis-v5.md's G and I rows accurately reflect the repo as of this commit.

Suggested commit message: "docs: document identity-resolution confidence model, correct stale gap analysis for Face Recognition and Blockchain modules"
```

---

## 5. Order + dependency summary

```
1 (env fix)             — independent, safe to do anytime, do it first for hygiene
2 (redaction bug)       — independent
3 (face-processing hardening + N+1 fix) — independent
4 (schema: persist entities) ─┐
5 (real NER-based resolution) ┘— 5 REQUIRES 4 to be merged first
6 (shared confidence module)  — touches code from 5 and from entity-resolution.service.ts, do after 5
7 (docs)                — do last, it references the model built in 5 and 6 by name
```

If you want to compress this into fewer commits, 1+2+3 are safe to squash together (all
independent cleanups). 4+5 should stay separate commits even though they're tightly coupled — the
schema migration is a distinct, reviewable change from the logic rewrite that consumes it.

//////////////////////////////////////////////////////////////////////////////////////////////////////////

CrimeNet — Agentic RAG Upgrade: Architecture + Antigravity Commit Plan

Repo analyzed: github.com/MEHULARORA11/CrimeNet (Bun + Express + Prisma/Postgres + Neo4j + Pinecone + LangChain.js + Better Auth, Next.js client). This doc is the design brief plus a sequence of ready-to-paste Antigravity prompts, one per commit, so you can review and commit each step individually instead of landing one giant diff.

1. What's actually there today (grounding)

The query path you asked me to upgrade lives in exactly two places:

POST /api/nl-query → nl-query.routes.ts → nl-query.controller.ts::handleNlQuery → nl-query/cypher-generator.service.ts::executeNlQuery. Today this is a single-shot chain: embed the raw question → searchCaseNarrative() (top 5, Pinecone) → stuff into one prompt → ChatOpenAI (gpt-4o-mini, temp 0) generates Cypher → run it against Neo4j → return. No retries, no grading of retrieved context, no query rewriting, no memory across turns. If the LLM emits bad Cypher, cypher-generator.service.ts just throws.
GET /api/semantic-search → semantic-search.controller.ts → vector-search/narrative-vector.service.ts::searchCaseNarrative, a thin wrapper over PineconeStore.similaritySearchWithScore.

Two constraints that every new component below must respect, because they're load-bearing security decisions already made in this repo:

Case-scoped Pinecone namespaces are the RBAC wall. docs/vector-search-pinecone.md documents that narrative vectors are namespaced case-{caseId} specifically so an investigator without clearance on a case can never get a semantic hit from it — "the vector database is physically incapable of returning ... hits from a ... case they do not have the rights to query." Any new memory/RAG component (mem0 included) must be partitioned the same way, or it becomes a cross-case data-leak vector that quietly undermines this wall.
Every NL query is audited. nl-query.controller.ts calls logAuditAction() with action: 'NL_QUERY' today. New pipeline metadata (HyDE doc used, CRAG grade, retry count, memories retrieved) needs to land in that same audit trail, not bypass it — this is a policing tool, and "why did the AI say this" needs to be reconstructable later. security/anomaly-insider-threat.service.ts also keys off audit log volume for insider-threat detection, so don't change the shape of what's logged in ways that break it.

Other things worth knowing before you touch this:

Everything is ESM TypeScript on Bun — imports use explicit .js extensions even for .ts source files (from '../env.js'). Follow that convention exactly or the build breaks.
Response/error conventions are centralized: AppResponse.ok(res, message, data) and AppError.badRequest(...) / .forbidden(...) etc. — controllers never build raw res.json().
env.ts is the only place allowed to read process.env outside of lib/ — it's a Zod schema that throws at boot if anything required is missing. Every new env var goes here, not scattered process.env.X reads.
server/.env.example currently has a corrupted tail — the last block (Neo4j vars) got pasted in as UTF-16 and renders as literal null-byte garbage after INNGEST_DEV=1. Worth cleaning up while we're extending this file anyway.
There is no PostHog anywhere in the repo yet (confirmed by grep across the whole tree) — and no client-side NL-query UI either (docs/gap-analysis-v5.md explicitly notes "no ... NL query exists" on the client). So the PostHog work is a from-scratch, ship-it-hardened-on-day-one integration, not a retrofit.
There's no pgvector — it was deliberately removed in favor of Pinecone-for-everything (see docs/build-spec-v5.md line 15). So mem0's memory store should not quietly reintroduce a Postgres vector extension; use mem0 Platform (hosted) so no new infra is needed, consistent with how the rest of the stack avoids self-hosting a second vector database.
No Conversation/Message Prisma models exist. That's fine — mem0 owns its own storage, so short/long-term memory doesn't need a migration.
2. Target architecture

Replace the single-shot chain in executeNlQuery with a bounded, self-correcting loop:

question ──► [HyDE] generate hypothetical narrative passage
                 │
                 ▼
        [Retrieve] Pinecone similaritySearch, namespace case-{caseId},
                     query = hypothetical doc (not the raw question)
                 │
                 ▼
        [CRAG grade] LLM-as-judge scores retrieved chunks:
           CORRECT ──────────────► use as-is
           AMBIGUOUS ─► rewrite query, re-retrieve once ─► use best effort
           INCORRECT ─► drop narrative context, flag ragContextUsed=false
                 │
                 ▼
        [mem0 recall] last 10 turns (short-term) + relevant long-term
                        facts for this (caseId, userId) thread
                 │
                 ▼
        [Generate Cypher] same prompt shape as today, now with
                            CRAG-graded context + memory context
                 │
                 ▼
        [Execute against Neo4j] ──fails──► feed error back to LLM,
                                             regenerate Cypher (max 2 retries)
                 │
                 ▼
        [mem0 write] persist this turn (short-term ring buffer of 10 +
                       long-term fact extraction), scoped to caseId+userId
                 │
                 ▼
        respond + audit log (hyde doc, CRAG grade, retries, memories used)

This whole thing becomes a LangGraph state machine (@langchain/langgraph — already LangChain-native, so it slots in next to the existing @langchain/openai/@langchain/pinecone deps instead of adding a second agent framework). That's the "loop engineering" piece: bounded retries with an explicit max-iteration guard, instead of a linear try/catch that just throws.

Every LLM call in that diagram — HyDE generation, CRAG grading, query rewriting, Cypher generation, Cypher-repair — goes through one harness function instead of each service instantiating its own ChatOpenAI. That's what makes it "smooth": one place for timeouts, retries, structured-output validation, and audit tracing, instead of five copies of the same boilerplate.

New/changed files:

File	Purpose
server/src/env.ts, server/.env.example	new env vars + cleanup
server/src/lib/llm-harness.ts	hardened, single entry point for all LLM calls
server/src/nl-query/hyde.service.ts	hypothetical-document generation
server/src/nl-query/corrective-rag.service.ts	retrieval grading + correction
server/src/nl-query/memory.service.ts	mem0 short/long-term wrapper, case+user scoped
server/src/nl-query/query-graph.service.ts	LangGraph orchestrator (the loop)
server/src/nl-query/cypher-generator.service.ts	kept as the legacy path behind a flag; Cypher-prompt logic reused by the graph
server/src/controllers/nl-query.controller.ts	branch on RAG_PIPELINE_MODE, pass userId, richer audit metadata
client/lib/analytics/posthog.ts, client provider	PostHog, shipped hardened
client/next.config.ts	CSP headers scoping PostHog
docs/rag-pipeline.md	architecture doc, same style as docs/vector-search-pinecone.md

A RAG_PIPELINE_MODE env flag (legacy default → agentic once verified) means you can land all of this without flipping production behavior until you're ready, and roll back instantly by flipping one env var if the graph misbehaves during your demo.

3. The Antigravity prompts

Run these in order, one commit per prompt. Each one is self-contained — paste it into a fresh Antigravity session if you want, it doesn't depend on Antigravity remembering earlier turns. Suggested commit message is given at the end of each prompt; ask Antigravity to use it.

Before you start, tell Antigravity where the repo lives locally, since these prompts refer to it as the current working directory.

/////////////////////////////////////////////////////////////////////////////////////////////////////////

# CrimeNet — Deep Audit + Antigravity Commit Plan

Repo audited: `MEHULARORA11/CrimeNet` @ commit `e8e5e73` (2026-09-15, 72 commits total, built 2026-08-31 → 2026-09-15).

## 0. TL;DR

The codebase is genuinely stronger than the repo's own `docs/gap-analysis-v5.md` claims — that file says NER, Graph Analytics, and Geospatial are "Not started," but all three are fully wired as of the last two days of commits. The schema design, RBAC model, and the HyDE/CRAG/mem0 agentic query pipeline are well above hackathon-average quality, with real design-rationale comments throughout.

That said, there are **two exploitable security holes** (one has a real CVE precedent in a near-identical open-source project), a **self-acknowledged O(n²) / duplicate-record bug** in entity resolution, **zero test coverage**, and several "simulated" pieces of logic that are dressed up to look real (insider-threat detection, PII redaction) but won't survive a judge or a red-team asking "wait, how does this actually work?"

Everything below is organized so you can hand each numbered prompt to Antigravity as its own commit, in order. Later prompts assume earlier ones landed.

---

## 1. What's actually built (corrected gap analysis)

| Module | `gap-analysis-v5.md` says | Actual state as of `e8e5e73` |
|---|---|---|
| NER/RE | Not started | Built — `ner-service/` (spaCy) + `server/src/nlp/` client, wired into ingestion, persists to `CaseNarrativeEmbedding.extractedEntities` |
| Graph Analytics | Not started | Built — `centrality.service.ts` (GDS PageRank/degree/betweenness), `community.service.ts`, `link-prediction.service.ts` |
| Geospatial | Not started | Built — H3 indexing, `CrimeZoneScore`, scheduled recompute, deck.gl map view |
| Entity Resolution & Graph | Not started | Built — fuzzy + phonetic matching, confirm/reject flow, Postgres→Neo4j write-through |
| NL Query / Agentic RAG | (not in that doc's scope) | Built in the last 10 commits — HyDE, Corrective RAG, LangGraph self-correction, mem0 case-scoped memory, all gated behind `RAG_PIPELINE_MODE` |

Nothing wrong with shipping fast — just don't hand a judge `gap-analysis-v5.md` as-is; it will make the project look less finished than it is. Prompt #10 below fixes this.

---

## 2. Critical findings

### 2.1 [CRITICAL — security] LLM-generated Cypher runs with no enforcement, only a prompt instruction
`server/src/nl-query/cypher-generator.service.ts`

The natural-language-to-Cypher pipeline works like this: RAG context (pulled from Pinecone, which is itself populated from case narrative text) gets stuffed into a prompt, GPT-4o-mini generates a raw Cypher string, and `executeNeo4jCypher()` (lines 59–83) hands that string straight to `session.run(cypher)` — a **write-capable** Neo4j session (`server/src/graph/neo4j.client.ts` never configures a read-only driver or session mode). The only defense is rule #4 in the prompt text: *"Ensure the query is read-only... Never generate write clauses."* That's a request to the model, not a constraint the database enforces. There's also no query timeout and no server-side row cap — `LIMIT 50` is likewise just something the prompt asks the LLM to include.

This is not a theoretical risk. A near-identical pattern (LLM-generated Cypher piped unvalidated into `session.run()`/`tx.run()`) is **CVE-2026-55615**, disclosed against `langroid`'s `Neo4jChatAgent` — full graph read/write/delete via prompt injection, with an SSRF/RCE escalation path through `LOAD CSV` and APOC procedures if they're enabled. Anyone who can influence what ends up in the RAG context (i.e., anyone who can get text into a case file that later gets embedded) can influence the Cypher the LLM emits.

**Fix priority: do this first.** See Prompt #1.

### 2.2 [HIGH — security] Gateway token check is timing-unsafe and has a hardcoded fallback secret
`server/src/security/key-management.client.ts` (lines 11–14) and `server/src/security/zero-trust-gateway.middleware.ts` (line 17)

`getSecret('GATEWAY_SECRET_TOKEN')` falls back to the literal string `'dev-gateway-token-123'` if the env var isn't set — meaning the gateway "fails open" to a publicly-visible-in-this-repo default rather than failing closed. The comparison itself (`token !== expectedToken`) is a plain `!==`, not constant-time, so it's theoretically vulnerable to timing attacks on top of that.

### 2.3 [HIGH — accuracy/scale, self-acknowledged in the code] Entity resolution is O(n²) and floods the DB with duplicate Person rows
`server/src/services/entity-resolution.service.ts`

Every ingestion run pulls **every** `Person` row in the entire database (`prisma.person.findMany` with no `where` beyond `fullName: { not: null }`, no limit) and does a full nested-loop fuzzy + phonetic + alias comparison against every extracted name. The code says so itself: *"In a massive DB this would be chunked/filtered, but for now we pull candidates."* This is fine at demo scale (dozens of people) and will visibly degrade the moment you seed a few thousand.

Worse for demo quality: **a new `Person` row is created for every single name mention**, even when a strong match is found (lines 74–79 run unconditionally before the match check). Mention the same suspect in five different documents in the same case and you get five separate `UNIDENTIFIED` Person rows, each spawning its own pending `EntityResolutionCandidate` that an investigator has to manually confirm — for what should visually look like one clean resolved identity. This will make the entity-resolution demo look buggier than the underlying algorithm actually is.

### 2.4 [MEDIUM — honesty risk] Insider-threat detection and PII redaction are simulated, but don't read that way
- `server/src/security/anomaly-insider-threat.service.ts` — thresholds are hardcoded (>100 actions/15min, >10 face-match reads, >20 NL queries) and the code comments admit it: *"To compute z-score, we would normally compare against the user's historical baseline... For the hackathon demo, we simulate the calculation."* There's no actual per-user or per-role statistical baseline anywhere — this will not survive a judge asking "show me the z-score calculation."
- `server/src/security/pii-redaction.service.ts` — "k-anonymity" redaction is an **unsalted** SHA-256 hash of the name, truncated to 4 hex characters (16 bits of entropy) into `Redacted-Civilian-XXXX`. Unsalted means anyone with a plausible name list can rainbow-table it back to the original name in seconds. It's also not actually k-anonymity (no group-size guarantee) — it's pseudonymization, and should be described as such.

### 2.5 [MEDIUM] `client/lib/permissions.ts` is a hand-copied duplicate of `server/src/auth/rbac.policy.ts`
Both files have the identical `RBAC_POLICY` object typed out twice. The client file literally has `// TODO(gap): source this from the backend via the OpenAPI pipeline rather than duplicating it here.` They happen to match today; there's nothing stopping them from silently drifting the next time either one is edited, which would produce a UI that shows/hides controls based on a permission model the backend no longer enforces (or vice versa).

### 2.6 [MEDIUM] NER quality ceiling: generic small spaCy model + regex, no domain tuning
`ner-service/main.py`

`en_core_web_sm` is spaCy's smallest, most general English model — it was not trained on Indian names, police-report language, or FIR-style narrative structure, all of which this system's entire input distribution is made of. The relation extraction is a hand-rolled subject-verb-object walk over the dependency tree, and the code itself calls it *"Simplistic Subject-Verb-Object extraction."* The phone-number regex is a loose international pattern that will false-positive on plenty of 10-digit numbers that aren't phone numbers, and the Indian-vehicle-plate regex has no state-code validation. None of this is wrong for a hackathon MVP — but it's the single biggest lever on "how accurate is the extraction," which is presumably a judged criterion.

Also: neither `ner-service` nor `face-recognition-service` has any authentication, request-size limit, or rate limiting on their HTTP endpoints. They're only reachable inside the docker network today, but there's no defense-in-depth if that assumption ever changes (e.g., someone exposes a port for debugging during the demo).

### 2.7 [LOW-MEDIUM — hygiene] Dependency and repo hygiene
- `better-auth` is `^1.7.2` in `server/package.json` but `^1.6.31` in `client/package.json` — silent version drift between two halves of the same auth flow.
- `client/package.json` depends on `ui-ux-pro-max-cli@^2.15.0` — an unusual, low-recognition package name. Worth a manual check on npm that this is what you think it is before it ships anywhere real; unfamiliar CLI-shaped packages are a known supply-chain vector.
- **Zero test files** in the entire repo (`*.test.ts` / `*.spec.ts` count: 0), across a codebase that includes RBAC, evidence chain-of-custody, and confidence scoring.
- **No CI** — no `.github/workflows` at all, so nothing currently stops a broken build or a `bun run build` failure from being merged.
- **No root README** — only `client/README.md` and `server/README.md` exist; there's no single entry point explaining what CrimeNet is, which matters a lot for a hackathon judge's first 60 seconds.
- `docs/ethics-privacy-governance.md` doesn't include an explicit scope boundary ("this is network-position analysis of an open case, not predictive policing, not guilt-scoring"). Multiple other SIH 2026 teams building against the same NCRB/MHA problem statement lead with exactly this language, because it's what the problem statement's ethics reviewers are trained to look for. Right now CrimeNet's ethics doc talks about synthetic faces and PII redaction but never says the one sentence that heads off "is this predictive policing?" as a question.

---

## 3. What's genuinely strong — don't let Antigravity "refactor" these away

- **Schema design** (`server/prisma/schema.prisma`): the deliberate non-linking of `Person` to `Phone`/`Vehicle`/`BankAccount` (ownership as a confidence-scored edge, not a hard FK) is the correct call for an evidentiary system, and it's explained in the file header — keep that comment block as living documentation.
- **RBAC model** (`rbac.policy.ts` + `rbac.middleware.ts` + `station-scope.middleware.ts`): single source of truth, station-scoping separated cleanly from resource-permission checks, warrant-gated escalation for the three most sensitive resources. This is a genuinely good pattern.
- **Confidence-tier separation** (`resolution-confidence.ts`): keeping text-match and face-match thresholds on separate numeric scales instead of forcing them into one unified number, with an explicit comment explaining why, is the right instinct and should be the template for any new scoring you add.
- **HyDE → Corrective RAG → LangGraph self-correction → mem0** pipeline: this is a legitimately modern agentic-RAG architecture, ahead of what "generate Cypher directly from the question" (which is what most competing SIH teams' repos appear to do, per the research below) would give you. The gap isn't the RAG design — it's that the final Cypher-execution step (§2.1) undoes the safety the RAG grading was trying to build.

---

## 4. Research: what "next level" looks like

- CrimeNet is one of several SIH 2026 teams building against the same MHA/NCRB Women Safety Division problem statement. Comparable public repos (`jvnsuman/Ai-Powered_criminal_network_analysis_system`, `Thxrun-07/AI-Powered-Criminal-Network-Analysis-System`, `Logesh-2006-AIDS/SIH2026-HAC`) converge on a few differentiators worth matching or beating: an explicit **"not predictive policing"** scope statement, an **explainability engine that traces every flag back to source evidence**, and — notably — an **offline/heuristic fallback when the LLM is unavailable**, so a live demo doesn't go dark if an API key or internet connection hiccups. CrimeNet has the explainability piece (`graph-explainer.service.ts`) and the ethics doc, but not the fallback path or the explicit scope sentence.
- On the security side, Neo4j's own team has published hardening guidance for exactly this "LLM writes Cypher" pattern: run the LLM-facing session against a **read-only database role/session mode**, add **timeouts, row limits, and token-aware truncation**, and treat `CREATE`/`MERGE`/`SET`/`DELETE`/`LOAD CSV`/APOC calls as things to reject before execution, not after. That maps directly onto Prompt #1 below.
- On entity resolution, the standard alternative to hand-rolled Levenshtein + Metaphone is **Fellegi-Sunter probabilistic record linkage** (the `splink` library is the reference open-source implementation) — it learns match/non-match weights per field instead of hardcoding thresholds, and it uses **blocking keys** to avoid the O(n²) full-table scan CrimeNet currently does. A full Splink integration is a new Python service and is too large for one commit, so it's noted here as a stretch goal rather than turned into a prompt — Prompt #5 instead fixes the immediate O(n²)/duplicate-row bug and strengthens the existing multi-signal scoring without a new service dependency.
- On retrieval accuracy: published Text2Cypher research (Microsoft/Neo4j, EMNLP 2025 industry track) documents specific, recurring hallucination patterns in single-shot NL→Cypher generation — models inventing relationship types or properties that don't exist in the schema. The fix is a **schema-grounding validation pass** (check that every label/relationship type in the generated query actually appears in the schema string you gave the model) before execution — cheap to add, folded into Prompt #1.

---

## 5. The Antigravity prompt series

Ten prompts, in dependency order. Give Antigravity one at a time; commit after each one passes. Every prompt below is self-contained — full file paths, current-state description, and required behavior — so you don't need to paste any earlier conversation back in.

---

### Prompt #1 — Harden the NL-query Cypher execution path (read-only + schema-grounding + timeout)

```
You're working on CrimeNet, a criminal-network-analysis platform. Backend is Bun/TypeScript/Express, using neo4j-driver against a Neo4j 5 Community instance with the Graph Data Science plugin. The natural-language query feature lives in server/src/nl-query/.

CURRENT STATE:
server/src/nl-query/cypher-generator.service.ts generates a raw Cypher string via an LLM (ChatOpenAI, gpt-4o-mini) from a natural-language question plus RAG context, then executes it by calling executeNeo4jCypher(cypher), which does `const session = neo4jDriver.session(); await session.run(cypher);`. The Neo4j driver itself (server/src/graph/neo4j.client.ts) has no read-only role or access-mode configuration anywhere — every session defaults to read-write. The only thing currently preventing a write query from executing is a line of prompt text telling the LLM not to generate one. There is no code-level validation of the generated Cypher before it runs, no query timeout, and no enforced row cap (the "LIMIT 50" is also just requested via the prompt, not enforced).

This is a real, exploitable vulnerability class: CVE-2026-55615 was disclosed against langroid's Neo4jChatAgent for the identical pattern (LLM-generated Cypher piped unvalidated into session.run()), giving full graph read/write/delete and an SSRF path via LOAD CSV. Since this system's RAG context is sourced from case-narrative text that ultimately comes from ingested documents, anyone who can get text into a case file can potentially influence what Cypher the LLM emits.

TASK — implement defense in depth, in this order (don't skip layers, they're not redundant with each other):

1. Database-level enforcement: modify server/src/graph/neo4j.client.ts (or add a new exported helper alongside it) to expose a way to run a query in an enforced read-only transaction — use the driver's `session.executeRead()` (not `session.run()` directly) for anything originating from LLM-generated Cypher. `executeRead` rejects write clauses at the driver/protocol level, not just by convention. Keep the existing default session export for the rest of the codebase (graph writers etc. still need write access) — add a clearly-named separate export/function specifically for the read-only path, e.g. `runReadOnlyCypher(cypher, params)`, so it's obvious at every call site which guarantee they're getting.

2. Pre-execution static validation in cypher-generator.service.ts: before calling the database at all, reject (throw a clear error) if the generated Cypher string (case-insensitively) contains any of: CREATE, MERGE, DELETE, DETACH, SET, REMOVE, DROP, LOAD CSV, CALL apoc.*, CALL dbms.*, CALL db.* (except db.labels/db.relationshipTypes if you use them for introspection — otherwise block all CALL db.* too). This is a belt-and-suspenders string check on top of #1, not a replacement for it — implement both.

3. Schema-grounding validation: after generation, before execution, parse out the node labels and relationship types the LLM actually used in the query (simple regex against `:LabelName` and `:REL_TYPE` patterns is fine — don't pull in a full Cypher parser dependency for this) and verify every one of them appears in the GRAPH_SCHEMA constant already defined in the same file. If the query references a label or relationship type not in the schema, reject it before execution with a clear error rather than letting Neo4j throw an opaque error or, worse, silently match nothing. Log what was rejected and why (not just that it was rejected) so this is debuggable later.

4. Query timeout and row cap, enforced by code not by prompt: pass a transaction timeout (5 seconds is a reasonable default — make it a named constant) via the driver's transaction config, and after retrieving results, hard-truncate to 50 rows in code even if the LLM's query didn't include a LIMIT clause or included a larger one. Return a boolean flag like `truncated: true` alongside the results so the frontend can show "showing first 50 of N results" instead of silently dropping rows with no indication.

5. Update the CYPHER_PROMPT rules comment block to note that these are now enforced in code, not just requested — don't remove the existing prompt instructions (defense in depth: keep the model steered toward correct output even though you don't trust it), but add a one-line comment above the RULES section making clear that violations are now rejected programmatically, so future contributors don't assume the prompt text alone is the safety mechanism.

6. Do NOT change the RAG/HyDE/CorrectiveRAG pipeline logic in hyde.service.ts, corrective-rag.service.ts, or memory.service.ts — those are out of scope for this commit and are working correctly. Only touch cypher-generator.service.ts and neo4j.client.ts (plus any new small helper file if you prefer to keep the validation logic separate, e.g. server/src/nl-query/cypher-validator.ts).

ACCEPTANCE CRITERIA:
- A query like "delete all people" or a prompt-injected instruction to run DETACH DELETE must be rejected before it ever reaches the database, with a clear, loggable reason.
- A normal read query for an existing case still returns correct results, now via executeRead().
- A query referencing a nonexistent label/relationship type is rejected with a specific "unknown schema element" message rather than an opaque Neo4j error.
- Results are capped at 50 rows in code regardless of what the generated Cypher requested, with a `truncated` flag in the response type (update NlQueryResponse accordingly).
- Existing callers of executeNlQuery (check server/src/routes and server/src/controllers for the NL-query route) don't break — their response shape only gains the new `truncated` field, nothing is removed.

Commit message: "fix(nl-query): enforce read-only execution, schema-grounding validation, and query timeout on LLM-generated Cypher"
```

---

### Prompt #2 — Fix gateway token handling (constant-time compare, fail closed, no hardcoded secret)

```
You're working on CrimeNet (Bun/TypeScript/Express backend). This is a follow-up commit — Prompt #1's Cypher hardening should already be committed before you start this one, but this task doesn't touch that code.

CURRENT STATE:
server/src/security/key-management.client.ts, function getSecret(key), has this fallback for the gateway token specifically:
  if (key === 'GATEWAY_SECRET_TOKEN') {
    return process.env.GATEWAY_SECRET_TOKEN || 'dev-gateway-token-123';
  }
If the env var isn't set, the system silently accepts the hardcoded literal 'dev-gateway-token-123' as a valid token — meaning the "gateway auth" fails open to a value that's sitting in the repo's own source code.

server/src/security/zero-trust-gateway.middleware.ts, function requireGatewayToken, compares the incoming token like this:
  if (token !== expectedToken) { return next(AppError.forbidden(403, 'Invalid gateway token')); }
Plain string inequality is not constant-time, which is a (minor but free-to-fix) timing side channel on a security-critical comparison.

TASK:
1. In key-management.client.ts: remove the hardcoded 'dev-gateway-token-123' fallback entirely. If GATEWAY_SECRET_TOKEN is not set in the environment, getSecret('GATEWAY_SECRET_TOKEN') should either throw a clear startup-time error (preferred — fail loud, fail early) or return undefined/null and require the caller to handle the missing-secret case explicitly. Pick the throw-at-call-time approach for this function specifically (other keys read via getSecret can keep returning '' as before — only change behavior for GATEWAY_SECRET_TOKEN). Add a comment explaining that a hardcoded fallback for a real credential is exactly the anti-pattern this function's docstring says it's a seam to avoid.

2. Check server/src/env.ts (referenced in server/src/security/anomaly-insider-threat.service.ts's sibling files and in earlier commits like "validate NER_SERVICE_URL through env.ts instead of raw process.env" — follow that established pattern) and add GATEWAY_SECRET_TOKEN as a required, validated environment variable there if env.ts uses something like a Zod schema for env validation (check how NEO4J_URI, NEO4J_PASSWORD etc. are declared and match that exact pattern). If GATEWAY_SECRET_TOKEN is now validated at startup via env.ts, key-management.client.ts's getSecret function can read it from `env.GATEWAY_SECRET_TOKEN` directly instead of `process.env.GATEWAY_SECRET_TOKEN`, consistent with how the rest of the codebase avoids raw process.env access.

3. In zero-trust-gateway.middleware.ts: replace the `token !== expectedToken` comparison with a constant-time comparison using Node's built-in `crypto.timingSafeEqual`. Note that timingSafeEqual requires both buffers to be the same length, so you'll need to compare lengths first (returning the same 403 either way, without leaking which check failed) and convert both strings to Buffers before comparing. Keep the existing AppError.unauthorized / AppError.forbidden error shapes unchanged so nothing downstream that handles these errors needs to change.

4. Update server/.env.example to include GATEWAY_SECRET_TOKEN with a comment noting it's required and must be a real generated secret, not a placeholder, in any environment beyond pure local dev with the docker-compose defaults.

ACCEPTANCE CRITERIA:
- Starting the server with GATEWAY_SECRET_TOKEN unset now fails clearly (at env validation / startup) rather than silently accepting a known hardcoded value.
- requireGatewayToken correctly accepts a matching token and rejects a non-matching one, using timingSafeEqual.
- No hardcoded credential strings remain anywhere in security/key-management.client.ts.
- docker-compose.yml's existing dev environment variables (which already set real values for local dev) continue to work unchanged — this task is about removing the silent fallback, not breaking local development, so confirm docker-compose.yml already sets GATEWAY_SECRET_TOKEN for the server service; if it doesn't, add a dev-only value there (not in application code).

Commit message: "fix(security): remove hardcoded gateway token fallback, enforce constant-time comparison, fail closed on missing secret"
```

---

### Prompt #3 — Add authentication and input limits to the internal Python microservices

```
You're working on CrimeNet. Two internal FastAPI microservices exist: ner-service/main.py (spaCy-based entity/relation extraction, port 8000) and face-recognition-service/main.py (InsightFace-based face embedding, port 8001). Per docker-compose.yml, both are only reachable from the `server` container over the internal docker network today — but neither has any authentication, request size limit, or rate limiting on its endpoints, so there's no defense-in-depth if a port ever gets exposed during debugging or deployment.

CURRENT STATE:
- ner-service/main.py exposes POST /extract with no auth check and no limit on req.text length — a very large text body will be tokenized by spaCy with no bound on processing time.
- face-recognition-service/main.py exposes POST /detect-and-embed with no auth check and no limit on uploaded image size/dimensions before it's decoded and run through InsightFace.
- server/src/security/zero-trust-gateway.middleware.ts already implements a Bearer-token check pattern for external feeds — reuse the same shape/spirit for internal service-to-service auth, but as a *separate* secret from GATEWAY_SECRET_TOKEN (that one's for external CDR/bank feeds per docs/architecture.md; this one is purely internal service-to-service).

TASK:
1. Add a shared-secret header check to both Python services. In each main.py, add a dependency (FastAPI's `Depends`) that checks a header, e.g. `X-Internal-Service-Key`, against an environment variable `INTERNAL_SERVICE_KEY` read via `os.environ` at startup (fail to start if it's not set — don't default to a hardcoded value, matching the fix made to the gateway token in the TypeScript side). Apply this dependency to /extract and /detect-and-embed respectively; leave /healthz unauthenticated (health checks need to work without a secret).

2. On the TypeScript side, find where these services are called from (search server/src for the base URLs — likely in server/src/nlp/ and server/src/face-recognition/ or server/src/services/, given NER_SERVICE_URL is referenced in server/src/routes/health.routes.ts and was validated via env.ts in an earlier commit). Add the INTERNAL_SERVICE_KEY header to those outgoing requests, reading the key via env.ts the same way other secrets are handled.

3. Add input limits:
   - ner-service: reject (422) any request where len(req.text) exceeds a constant MAX_TEXT_LENGTH (pick 50,000 characters as a reasonable ceiling for a single document chunk — document why in a comment).
   - face-recognition-service: reject (413) any uploaded file larger than a constant MAX_IMAGE_BYTES (10 MB is reasonable), checked from the upload before decoding with cv2.imdecode, and cap the detection input dimension (the existing det_size=(640,640) is already a de facto cap for detection, but add an explicit check that rejects absurdly large source images, e.g. >8000px in either dimension, before InsightFace processes them at all — this protects against decompression-bomb-style large images).

4. Update docker-compose.yml to pass INTERNAL_SERVICE_KEY as an environment variable to the server, ner-service, and face-recognition-service containers (a dev-only shared value is fine there, same pattern as the other dev secrets already in that file).

5. Update both requirements.txt files only if a new dependency is genuinely needed (it shouldn't be — FastAPI's Depends and os.environ are enough).

ACCEPTANCE CRITERIA:
- Calling /extract or /detect-and-embed directly (e.g. with curl) without the correct X-Internal-Service-Key header returns 401, not a processed result.
- The existing server-to-microservice calls continue to work end-to-end because they now send the header.
- An oversized text body or image is rejected with a clear 4xx before any model inference runs, not after.
- /healthz on both services still works with no auth, so the existing docker-compose healthchecks don't break.

Commit message: "feat(security): add internal service-to-service auth and input size limits to ner-service and face-recognition-service"
```

---

### Prompt #4 — Fix entity-resolution scaling and duplicate-Person flooding

```
You're working on CrimeNet (Bun/TypeScript backend, Postgres via Prisma). The entity-resolution pipeline that matches newly-extracted names against existing Person records has two related problems.

CURRENT STATE — server/src/services/entity-resolution.service.ts, function resolveExtractedPersons(personNames: string[]):
1. It loads every Person row in the entire database with `prisma.person.findMany({ where: { fullName: { not: null } }, select: {...} })` — no limit, no filtering — then does a nested loop comparing every extracted name against every existing person (fuzzy + phonetic + each alias). The code comment admits: "In a massive DB this would be chunked/filtered, but for now we pull candidates." This is O(n × m) with no blocking key, and will get slow as the Person table grows past a few thousand rows.
2. For every extracted name, it unconditionally creates a brand-new Person row (`prisma.person.create(...)`, status UNIDENTIFIED) BEFORE checking whether a strong match was found, and does this on every call — so if the same person's name appears in five different documents within the same case (very common — a suspect gets mentioned repeatedly across an FIR, witness statements, and call records), you get five separate new Person rows, each spawning its own pending EntityResolutionCandidate, instead of recognizing "I already created a pending person for this exact extracted name in this case recently."

TASK:
1. Add a blocking step before the full comparison: instead of comparing every extracted name against the entire Person table, first filter candidates by a cheap blocking key — the standard approach is comparing on a normalized first-few-characters key or a phonetic code prefix. Since phonetic-match.service.ts already computes a Metaphone code, use that: precompute (or query) existing persons whose Metaphone code shares at least the first 2 characters with the extracted name's Metaphone code, and only run the full fuzzy/phonetic scoring against that reduced candidate set. Structure this as a Prisma query with a `where` clause if you add a stored/indexed metaphone column, OR as an in-memory pre-filter if adding a schema column is out of scope for this commit — prefer the in-memory pre-filter approach for this commit to avoid a migration, but leave a comment noting that a stored+indexed metaphone-prefix column (with a migration) is the correct fix once the Person table is large enough that even the pre-filter's initial full-table load becomes the bottleneck.

2. Fix the duplicate-Person flood: before calling `prisma.person.create(...)` for an extracted name, first check whether an UNIDENTIFIED Person with this exact normalized name already has a PENDING EntityResolutionCandidate within the same case context (you'll need to pass caseId or evidenceFileId into resolveExtractedPersons if it isn't already threaded through — check its call site in process-source.service.ts or wherever it's invoked from the ingestion pipeline, and thread the case/source identifier through if missing). If such a pending person+candidate already exists for this same raw name in this case, don't create a new Person row — instead, this is a second corroborating mention of the same unresolved name, so increment/record that corroboration (at minimum, this is a good use of the existing source-reliability.service.ts's corroborationCount concept — check whether EntityResolutionCandidate or a related model already has anywhere to record "seen N times," and if not, note in a comment that this is a natural follow-up rather than expanding schema in this same commit unless it's a trivial addition).

3. Update the inline comment that currently says "In a massive DB this would be chunked/filtered, but for now we pull candidates" to reflect the new blocking behavior, or remove it if the blocking step fully addresses what it was flagging.

4. Do not change the underlying fuzzy/phonetic scoring functions themselves (fuzzy-match.service.ts, phonetic-match.service.ts, resolution-confidence.ts) — this commit is about the orchestration logic in entity-resolution.service.ts, not the matching algorithms.

ACCEPTANCE CRITERIA:
- resolveExtractedPersons no longer loads the entire Person table unconditionally for every call — verify with a comment or a quick manual trace showing the blocking filter runs first.
- Calling resolveExtractedPersons twice with the same extracted name for the same case does NOT create two separate Person rows / two separate pending candidates — it should recognize the second mention rather than duplicate it.
- Calling it with a genuinely new name still correctly creates a new Person + candidate as before.
- Existing tests (if any exist by the time you do this — Prompt #6 adds test infra) around this file still pass; if none exist yet, that's expected at this point in the sequence.

Commit message: "fix(entity-resolution): add blocking prefilter to avoid full-table O(n^2) scan, stop creating duplicate Person rows for repeat name mentions within a case"
```

---

### Prompt #5 — Strengthen entity-resolution scoring (multi-signal, Indian-name-aware phonetic matching)

```
You're working on CrimeNet. This follows Prompt #4 (blocking/duplicate fix) — that should be committed first, this commit only touches the scoring/matching side, not the orchestration side.

CURRENT STATE:
- server/src/entity-resolution/fuzzy-match.service.ts scores purely on normalized Levenshtein distance ratio.
- server/src/entity-resolution/phonetic-match.service.ts uses the `metaphone` npm package, which implements the classic Metaphone algorithm — designed for English-language phonetics. It will under-perform on Indian names with transliteration variance (e.g. "Mohammed" / "Muhammad" / "Mohd", or names with silent/variant vowel transliteration), which is presumably the dominant name distribution for an India-focused system per docs/build-spec-v5.md.
- The Prisma schema already has a `ResolutionMatchMethod` enum value `SECONDARY_SIGNAL // phone/vehicle/DOB/case overlap` — meaning the schema was designed to support corroborating non-name signals (shared phone number, shared vehicle, same case, overlapping DOB) boosting confidence, but check whether server/src/services/entity-resolution.service.ts and the entity-resolution/ directory actually implement any SECONDARY_SIGNAL scoring today — if not, this is a documented-but-unbuilt piece of the design.

TASK:
1. Add a second phonetic scoring path for Indian names alongside the existing Metaphone one, rather than replacing it. A lightweight, dependency-free approach: normalize common transliteration variants before comparing (e.g. a small substitution table: 'mohammed'/'muhammad'/'mohd' family, 'v'/'w' interchange common in some regional transliterations, doubled-consonant normalization). Don't try to build a full Indic phonetic algorithm from scratch in this commit — implement a pragmatic normalization-then-fuzzy-compare pass (normalize both names through the substitution table, then run the existing getFuzzyScore on the normalized forms) and export it as a new function, e.g. `getIndianNameVariantScore(a: string, b: string): number`, in a new file server/src/entity-resolution/name-variant-match.service.ts, with a comment explaining this is a pragmatic normalization heuristic, not a full phonetic model, and listing it as a good candidate for a future proper Indic-transliteration library if one is adopted later.

2. Wire this new score into entity-resolution.service.ts's matching loop as an additional signal alongside the existing fuzzy and phonetic checks — same pattern (only consider it if the existing scores haven't already reached MEDIUM confidence, matching how the current phonetic-fallback logic works), and use ResolutionMatchMethod.PHONETIC for it too (don't add a new enum value / schema migration for this — it's still fundamentally a phonetic-style variant match) unless you find it's trivial to add a distinguishing method value; if you do add one, it needs a corresponding Prisma migration, so only do that if you're confident it's in scope — otherwise keep it simple and reuse PHONETIC.

3. Implement basic SECONDARY_SIGNAL scoring if it's genuinely missing: when resolving a newly-extracted person, check whether the new person shares a corroborating signal (same case + an overlapping phone/vehicle/bank-account Ownership edge, if one exists in the ingested data for this extraction pass) with an existing candidate match, and if so, boost that candidate's confidenceScore using the existing calculateSourceReliability-style corroboration bonus pattern already established in source-reliability.service.ts (don't duplicate that logic — import and reuse calculateSourceReliability's corroboration-bonus concept, or call it directly if the shapes line up). If implementing this fully turns out to require ingestion-pipeline changes beyond entity-resolution.service.ts's current scope, implement the scoring function itself in entity-resolution/ and leave a clear TODO comment (in the existing TODO(schema) style already used in this file) describing exactly what ingestion-side wiring is still needed, rather than leaving it silently unbuilt with no note.

ACCEPTANCE CRITERIA:
- getIndianNameVariantScore correctly scores known transliteration-variant pairs (e.g. "Mohammed Khan" vs "Mohd Khan") higher than the current plain Metaphone comparison would.
- Existing fuzzy/phonetic behavior for names that were already matching correctly is unchanged (this is additive, not a replacement).
- Any SECONDARY_SIGNAL work either ships working end-to-end, or is explicitly and specifically TODO'd with a clear description of remaining ingestion-side wiring — not silently absent.

Commit message: "feat(entity-resolution): add Indian-name transliteration-variant matching and secondary-signal corroboration scoring"
```

---

### Prompt #6 — Add automated test coverage for the pure-logic modules

```
You're working on CrimeNet (Bun/TypeScript backend). There are currently zero test files anywhere in the repository (confirmed: no *.test.ts or *.spec.ts files exist). Bun has a built-in test runner (`bun test`) that needs no extra dependency.

TASK: add a first batch of tests targeting the modules that are pure functions (no database, no network, no LLM calls) — these are the highest-value, lowest-effort tests to add first, and several of them are exactly the modules a judge or auditor is most likely to probe (RBAC, confidence scoring, anomaly detection).

1. Create server/src/auth/rbac.policy.test.ts — test hasAccess() for every (Role, Resource) combination that appears in RBAC_POLICY, plus at least one resource each role should NOT have access to (e.g. AUDIT_LOGGER should not have access to 'faceMatch' or 'userManagement'). Assert INSPECTOR does not have 'userManagement' or 'auditLog' access.

2. Create server/src/auth/station-scope.middleware.test.ts — test withStationScope(): INSPECTOR gets policeStationId injected into the where clause; ADMIN and AUDIT_LOGGER get the base where clause unchanged; an INSPECTOR with a null/undefined policeStationId gets the '__no_station__' sentinel injected (confirming the fail-safe behavior described in the existing code comment).

3. Create server/src/entity-resolution/fuzzy-match.service.test.ts — test getFuzzyScore(): identical strings score 1, completely different strings score low, empty-string inputs return 0, case-insensitivity works, and at least one realistic near-miss pair (e.g. a one-character typo in a name) scores appropriately high.

4. Create server/src/entity-resolution/resolution-confidence.test.ts — test classifyConfidence() at and around the tier boundaries (exactly at `high`, exactly at `medium`, just below `medium`) for both a text-style threshold set and a face-style threshold set, confirming boundary behavior (>= vs >) matches what's documented in the function's own comments.

5. Create server/src/security/source-reliability.service.test.ts — test calculateSourceReliability() for each SourceType, confirming BANK/CDR score higher baseline than SOCIAL/HUMAN_INTEL, confirming the corroboration bonus is capped at the documented 0.3 max even with a very high corroborationCount, and confirming the final score is capped at 1.0. Also test explainReliabilityScore() returns the correct one of the three message branches (low/moderate/high-with-corroboration) for representative inputs.

6. Create server/src/graph/anomaly/anomaly-detection.service.test.ts — this one needs a mocked Prisma client since detectTransactionAnomalies and detectCallBursts both call prisma.*.findMany. Use Bun's built-in mocking (`import { mock } from 'bun:test'` or module-level mock of '../../lib/db.js') to return a fixed array of synthetic transactions/calls, and verify: a transaction far outside the mean+3sigma is flagged, a transaction within normal range is not flagged, the "fewer than 5 transactions" early-return works, and detectCallBursts correctly identifies a burst window using a hand-constructed sequence of calls with a known expected burst.

7. Add a `"test": "bun test"` script to server/package.json if one doesn't already exist.

8. If Prompt #1, #2, #4, or #5 have already landed by the time you do this, also add tests for any new pure functions they introduced (the Cypher schema-grounding validator from Prompt #1 is a great test target — feed it queries with valid and invalid labels/relationship types and confirm it rejects the invalid ones; the name-variant matcher from Prompt #5 is another good one). If those prompts haven't landed yet, skip this step — don't block this commit on them.

ACCEPTANCE CRITERIA:
- `bun test` runs successfully from server/ and all new tests pass.
- Coverage specifically hits the boundary/edge cases described above, not just one happy-path assertion per function.
- No test touches a real Postgres or Neo4j connection — anything that would need one is either a pure function (test directly) or gets its DB dependency mocked (anomaly-detection tests).

Commit message: "test(server): add unit test coverage for RBAC, station-scoping, entity-resolution scoring, source-reliability, and anomaly-detection modules"
```

---

### Prompt #7 — Add a minimal CI workflow

```
You're working on CrimeNet. There is currently no .github/workflows directory at all — no CI runs on push or PR. This follows Prompt #6 (test infra) — that should land first since this workflow will run those tests.

TASK: add .github/workflows/ci.yml that, on every push and pull_request targeting main (check the actual default branch name in the repo — use whatever it actually is), runs two jobs:

1. `server` job: sets up Bun (use the `oven-sh/setup-bun` action, pin to the major version already declared in server/package.json's packageManager field if one is set, otherwise latest), runs `bun install` in server/, runs `bunx prisma generate` (the schema references a generated client output path, so typecheck will fail without this step — check server/package.json's existing "build" script for the exact commands it already uses and mirror them), then runs `bun run build` (to catch TypeScript errors) and `bun test`.

2. `client` job: sets up Bun, runs `bun install` in client/, runs `bun run lint` (eslint is already configured per client/eslint.config.mjs) and `bun run build` (Next.js build — this will also catch TypeScript errors client-side since Next's build does type-checking by default unless explicitly disabled in next.config.ts, so check that file first).

Do NOT try to spin up Postgres/Neo4j/the Python microservices in CI for this first workflow — the tests added in Prompt #6 are deliberately DB-free/mocked so they don't need real infrastructure. A full integration-test CI job (with docker-compose services) is worth doing eventually but is out of scope for this commit — leave a comment at the top of the workflow file noting that as a follow-up.

Keep the workflow file itself well-commented since it's the first CI this repo has had — someone reading it later shouldn't need to guess why each step exists.

ACCEPTANCE CRITERIA:
- The workflow file is valid YAML and uses correctly-scoped, current action versions (check the actual latest stable major version tags for actions/checkout and oven-sh/setup-bun rather than guessing).
- Both jobs would pass against the current state of the repo (mentally trace through server/package.json and client/package.json's actual scripts to confirm the commands you're using in the workflow match what those scripts actually do).

Commit message: "ci: add GitHub Actions workflow for server build/test and client lint/build"
```

---

### Prompt #8 — Replace simulated insider-threat thresholds with real per-user rolling baselines

```
You're working on CrimeNet (Bun/TypeScript, Postgres via Prisma). 

CURRENT STATE — server/src/security/anomaly-insider-threat.service.ts:
detectInsiderThreatAnomaly(userId, currentAction) uses three hardcoded, global thresholds against a 15-minute window of the user's own AuditLog rows: >100 total actions, >10 faceMatch READs, >20 NL_QUERY actions. The code's own comment admits: "To compute z-score, we would normally compare against the user's historical baseline or the global baseline. For the hackathon demo, we simulate the calculation." There is no actual baseline stored anywhere, and the same three numbers apply uniformly to every user regardless of their normal activity level (a very active INSPECTOR who normally runs 15 NL queries in a busy 15-minute stretch looks the same as someone doing something anomalous relative to their own normal pattern).

TASK:
1. Add a new Prisma model to track a rolling per-user baseline. In server/prisma/schema.prisma, add something like:
   model UserActivityBaseline {
     id              String   @id @default(cuid())
     userId          String   @unique
     user            User     @relation(fields: [userId], references: [id])
     actionType      String   // matches AuditAction enum values, one row per (userId, actionType) — reconsider @unique above if so, likely @@unique([userId, actionType]) instead of userId alone
     rollingMean     Float    @default(0)
     rollingStdDev   Float    @default(0)
     sampleCount     Int      @default(0)
     updatedAt       DateTime @updatedAt
     @@unique([userId, actionType])
     @@map("user_activity_baseline")
   }
   Adjust field names/types as needed to fit the existing schema.prisma conventions (check how other models in the file are structured/commented and match that style, including a doc comment explaining what this table is for, in the same explanatory style as the rest of the file's header comments). Generate the migration (bunx prisma migrate dev --name add_user_activity_baseline, or whatever the existing migration workflow in server/prisma/migrations/ uses — check the naming pattern of existing migrations first).

2. Implement a real incremental (online) mean/stddev update — Welford's algorithm is the standard numerically-stable approach for this and is simple to implement (a handful of lines: track count, mean, and M2, updating each with every new observation; stddev = sqrt(M2 / count) for count > 1). Add a function updateUserBaseline(userId, actionType, currentWindowCount) that's called periodically (once per relevant action, or batched — your call, but document which) to update the stored rolling mean/stddev for that user+actionType.

3. Rewrite detectInsiderThreatAnomaly to compute an actual z-score: fetch the user's stored UserActivityBaseline row for the relevant actionType, compute the current 15-minute window count (same query as today), and flag an anomaly if z-score = (currentCount - rollingMean) / rollingStdDev exceeds a threshold (3.0, matching the same sigma convention already used in graph/anomaly/anomaly-detection.service.ts for transaction anomalies — reuse that convention for consistency). Keep a sensible fallback for users with too few historical samples (sampleCount < some minimum, e.g. 10) — for those, fall back to the existing hardcoded global thresholds rather than computing a meaningless z-score from almost no data, and note in a comment that this is the intended cold-start behavior, not a bug.

4. Update the file's doc comment (currently says "Uses a rolling z-score/IQR approach... For the hackathon demo, we simulate the calculation") to accurately describe what's now actually implemented.

ACCEPTANCE CRITERIA:
- A user with a genuinely established baseline (sampleCount above the cold-start minimum) gets a real z-score-based flag, not a hardcoded threshold.
- A brand-new user (no baseline yet) still gets reasonable protection via the cold-start fallback, not a crash or a silently-never-flagged state.
- The Welford update is numerically correct — write at least a quick manual sanity check (or, better, a unit test alongside this commit following the pattern from Prompt #6 if that's already landed) confirming rollingMean/rollingStdDev converge to the actual mean/stddev of a known synthetic sequence.

Commit message: "feat(security): replace simulated insider-threat thresholds with real per-user rolling z-score baselines (Welford's algorithm)"
```

---

### Prompt #9 — Offline/degraded-mode fallback for the NL-query pipeline

```
You're working on CrimeNet. This should come after Prompt #1 (Cypher hardening) since it touches the same file area.

CONTEXT: the NL-query feature (server/src/nl-query/) depends on OpenAI (via @langchain/openai), Pinecone, and mem0 all being reachable and correctly configured. If any of those are down or misconfigured during a live demo or in a real deployment with intermittent connectivity, the natural-language query feature currently has no fallback — it just errors out, and the investigator loses that entire capability with no warning ahead of time.

TASK:
1. Add a lightweight health/availability check for the LLM dependency — a function isLlmAvailable() in a new or existing lib file (server/src/lib/llm-harness.js already exists per the codebase — check whether it already tracks failure state from its retry/timeout logic, and if so, reuse that rather than adding a separate check) that reflects recent failure history (e.g. the last N calls through the hardened LLM harness failed) rather than doing a fresh network round-trip on every single query (that would add latency to the common case).

2. Add a template-based fallback path in cypher-generator.service.ts (or a new file, server/src/nl-query/fallback-query.service.ts, if that keeps things cleaner) that handles a small set of common question shapes without calling the LLM at all — pattern-match on the incoming question text for a handful of high-value cases that map cleanly to a fixed parameterized Cypher template, for example:
   - "who is connected to <name>" / "who does <name> know" → a fixed 1-hop neighbor Cypher template with <name> extracted via simple string matching against known Person names in the case (query Postgres for a fuzzy-matched Person first, then run the fixed template with that resolved ID as a parameter).
   - "most connected person" / "who is the key player" → run the existing getCaseCentrality (from centrality.service.ts) directly instead of going through Cypher generation at all — this is already a safe, parameterized function, not LLM-generated text.
   - Anything that doesn't match a known template pattern when the LLM is unavailable should return a clear, honest response indicating natural-language query is temporarily degraded and suggesting the investigator use the graph view or centrality/community-detection panels directly instead — not a generic error, and not a guess.

3. Wire executeNlQuery to check isLlmAvailable() first: if unavailable, route through the fallback path above instead of attempting the LLM call (don't attempt-then-catch on every request — that adds latency and load on a service you already know is down). Update NlQueryResponse's type (or add a new field) to include a `mode: 'llm' | 'fallback'` indicator so the frontend can visibly show the investigator which mode answered their question, rather than presenting a fallback answer with the same confidence-implying UI as a full LLM answer.

4. Do not attempt to replicate the full HyDE/CorrectiveRAG sophistication in the fallback path — it's deliberately a much simpler, narrower safety net for a small number of common questions, not a second AI pipeline. Make that scope explicit in a comment at the top of the new fallback file.

ACCEPTANCE CRITERIA:
- With the LLM harness in a known-failing state (simulate this in a manual test or a unit test that mocks isLlmAvailable() to return false), a "who is connected to X" question still returns a real, correct answer via the fallback template.
- The same scenario for a question that doesn't match any fallback template returns an honest "temporarily degraded" response, not a crash and not a hallucinated-looking wrong answer.
- Normal operation (LLM available) is completely unaffected — no added latency from unnecessary availability checks on the hot path.
- The response type change is additive (new field), not a breaking change to the existing NlQueryResponse shape.

Commit message: "feat(nl-query): add template-based offline fallback for common questions when the LLM pipeline is unavailable"
```

---

### Prompt #10 — Sync documentation to actual repo state, add scope-boundary language, add root README

```
You're working on CrimeNet. This is the last commit in this sequence — do it after all the code-level prompts above have landed, since its job is to accurately document the state those commits produced.

CURRENT STATE:
- docs/gap-analysis-v5.md claims NER/RE, Graph Analytics, and Geospatial are "Not started" — they are all fully implemented as of recent commits (check server/src/nlp/, server/src/graph/analytics/, server/src/geospatial/ to confirm current reality before writing anything, don't just trust this prompt's description — the repo may have changed further since this prompt was written).
- docs/ethics-privacy-governance.md covers synthetic facial data and PII redaction but never states an explicit scope boundary about what the system does and doesn't do (it doesn't predictively score individuals outside an active case, it surfaces network-position signals like centrality/betweenness for a human investigator to review, not automated guilt determinations).
- There is no root-level README.md — only client/README.md and server/README.md exist, so there's no single entry point explaining what CrimeNet is, its architecture, and how to run it end-to-end.

TASK:
1. Re-audit docs/gap-analysis-v5.md against the actual current server/src, client/, ner-service/, face-recognition-service/, and ledger-service/ directory contents (module by module, matching the existing table format in that file) and rewrite the table to reflect true current status. Keep the existing "point-in-time correction, not a guarantee it will stay accurate" disclaimer style at the top — update the date. Keep genuinely-unbuilt items honestly marked as such (don't mark something "Built" that only partially exists).

2. Add a new section (or a few sentences integrated into the existing intro) to docs/ethics-privacy-governance.md stating the explicit scope boundary: this system analyzes network position and relationship patterns within data already gathered for an active, authorized investigation; it surfaces structural signals (e.g., high centrality, bridging position between clusters, statistical transaction/call anomalies) for a human investigator's review; it does not predictively score or flag individuals outside an active case, and no automated output in this system constitutes a determination of guilt or criminal involvement — every flag traces back to specific source evidence via the explainability panel (graph-explainer.service.ts) for the investigator to independently verify. Write this in plain, direct language, not corporate-compliance-speak.

3. Create a root README.md covering: what CrimeNet is (one paragraph, plain language, no marketing tone), the high-level architecture (client/Next.js, server/Bun+Express, Neo4j+GDS, Postgres+Prisma, Pinecone, the two Python microservices, the ledger service — a short bulleted list is fine, point to docs/architecture.md for the full trade-offs writeup rather than duplicating it), and a "running locally" section that's just `docker compose up` plus whatever .env setup is actually required (check server/.env.example and client/.env.example for what needs to be filled in, and say so explicitly — don't assume, verify against the actual current contents of those files since Prompts #2 and #3 added new required env vars). Link out to client/README.md and server/README.md for anything sub-project-specific rather than duplicating their content.

4. Do not modify docs/build-spec-v5.md — that's the original spec document and should stay as a historical artifact of what was planned, separate from gap-analysis-v5.md which tracks what's actually true today.

ACCEPTANCE CRITERIA:
- Every row in the rewritten gap-analysis-v5.md table is verified against actual current file contents, not assumed from this prompt's description.
- The new ethics scope-boundary language is present, clear, and doesn't overstate what was actually built (if the explainability panel doesn't yet trace every single flag type back to source evidence, say what it does cover accurately rather than writing aspirational marketing copy).
- Root README.md, when followed literally by someone who has never seen this repo, gets them to a running local environment without needing to guess anything not written down.

Commit message: "docs: sync gap-analysis to actual repo state, add explicit non-predictive-policing scope boundary, add root README"
```

---

## 6. Suggested order recap

1. Cypher execution hardening (critical security)
2. Gateway token fix (critical security)
3. Microservice auth + input limits (security)
4. Entity-resolution scaling/duplication fix (correctness)
5. Entity-resolution scoring upgrade (accuracy)
6. Test suite foundation
7. CI workflow
8. Real insider-threat baselines (replaces simulated logic)
9. NL-query offline fallback (resilience / competitive differentiator)
10. Documentation sync + ethics scope language (judging-critical polish)

Prompts 1–3 are the ones I'd genuinely not skip even for a hackathon demo — #1 in particular is a real vulnerability class with a disclosed CVE in a near-identical pattern, not a hypothetical.

////////////////////////////////////

# CrimeNet × Synthetic_Data_Generator — Compatibility Audit, Guardrailed Agent Design, Antigravity Prompt Series, Env Vars

Audited: `MEHULARORA11/CrimeNet` @ `d285ffe` (latest — 8 of the 10 prompts from the previous audit have already landed: read-only/schema-grounded Cypher, constant-time gateway token, internal-service auth, entity-resolution case-threading + blocking, Indian-name-variant scoring, the test suite, and real per-user anomaly baselines all exist in the repo now). `MEHULARORA11/Synthetic_Data_Generator` @ latest.

## 0. TL;DR

Your synthetic dataset is genuinely good test data — it's not just 1000 random people, the first 50 form a real interconnected syndicate across phone calls *and* bank transfers, with 20-30 external "unidentified" contacts mixed in, which is exactly the shape a network-analysis demo needs. But **CrimeNet cannot ingest most of it today.** There is no CSV parser registered anywhere in the pipeline, so the 50 CDR files and 50 transaction files have nowhere to go. The FIR PDFs *will* parse, but they'll go through a generic English NER model that's badly matched to what's actually in them — and 30 of your 1040 FIR PDFs are in Hindi/Gujarati/Marathi, which that model can't read at all (spaCy's `en_core_web_sm` doesn't tokenize Devanagari or Gujarati script — it'll silently extract nothing useful, not error out).

The good news: the schema already has the right shape for this. `EvidenceSourceType.CDR` and `EvidenceSourceType.BANK_STATEMENT` are already defined in the Prisma enum — nothing currently produces them. This is a case of "the data model anticipated this, the ingestion pipeline just doesn't implement it yet," which is a much smaller gap than it sounds.

For the new feature: what you're describing (agent proposes a graph edit, inspector must explicitly approve before anything is written, entity-resolved rather than string-matched, case-scoped, multimodal) maps almost exactly onto a pattern called human-in-the-loop tool approval, and you already have the one dependency it needs — `@langchain/langgraph` is already in `server/package.json` and already used for the read-only NL-query pipeline. This is an extension of infrastructure you already have, not a new system.

---

## 1. Synthetic_Data_Generator — exact data model (read from the generator source, not guessed)

| Artifact | Count | Format | How it's linked to a person |
|---|---|---|---|
| `data.json` | 1000 records | JSON, one object per person | This is the ground-truth key — `userId`, `name`, `phoneDetails.{phoneNumber,imei_number,imsi_number}`, `vehicle.{registrationNumber,identificationNumber}`, address, `crimeDetails` narrative. Not delivered to CrimeNet directly; it's what the other four artifact types were *generated from*. |
| `pdfs-english/FIR_NNNN_<name>.pdf` (+ `pdfs-hindi/`, `pdfs-gujrati/`, `pdfs-marathi/`, 10 each) | 1000 + 30 | PDF | The FIR document itself. **Structurally a labeled form, not free narrative** — see §1.1. |
| `cdrs/cdrs_<name>.csv` | 50 files (one per top-50 "syndicate" person) | CSV: `record_id,calling_number,called_number,imsi,imei,call_type,start_time,end_time,duration_sec,cell_id,term_cause,charge_usd` | By phone number. 70% of records are syndicate↔syndicate, 20% syndicate→external, 10% external→syndicate (20 "external" numbers are the deliberately-unidentified contacts in the network). |
| `transactions/transactions_<name>.csv` | 50 files | CSV: `Transaction_ID,Timestamp,Sender_Name,Sender_Account,Sender_IFSC,Receiver_Name,Receiver_Account,Receiver_IFSC,Amount,Channel,UTR_Ref,Narration` | **By full name string**, not an ID — `Sender_Name`/`Receiver_Name` must exactly match a `data.json` `name` field. 15 external bank entities mixed in the same way as the CDR external numbers. |
| `user-images/<first8ofUserId>_<name>.jpg` | 1000 | JPEG | Filename's 8-char hex prefix is literally the same value as the `FIR Number` field printed inside that person's FIR PDF — that's your join key between a face photo and a specific FIR. |

**Critical structural fact:** only the first 50 people (by `data.json` array order) have any CDR or transaction file. The other 950 are single-incident, no-network FIRs. If you ingest all 1000 as one case, you'll bury the one genuinely interesting connected network in 950 unrelated dots — see Prompt #6 for why the import pipeline needs to treat these as two different things.

### 1.1 The FIR PDFs are forms, not narratives — this changes what "accurate extraction" means

Extracted text from `FIR_0001_mrs_conchita_delgado.pdf` (your data, plain-text form fields, reproduced here only as short field-label fragments for technical reference, not as a copyrighted excerpt):

```
1. Document & Incident Details
FIR Number : 34916B12
...
2. Complainant / Informant Details
Full Name : Mrs Conchita Delgado
...
Phone Number : +16519730442
...
3. Properties / Items Involved
Mobile Phone IMEI : 51-443317-588102-0
...
Vehicle Registration No. : OY67AZX
```

Everything except the "Incident Description" paragraph in section 1 is a labeled field: `Label :` followed by a value, in a fixed section order (1. Document & Incident, 2. Complainant, 3. Properties, 4. Digital Footprint). This is true in the Hindi/Gujarati/Marathi versions too — the labels are translated but the same numbered-section, `Label :` structure is preserved.

Running general-purpose NER over this is solving a harder problem than you have. NER is for finding entities buried in free text where you don't know where they'll appear. Here, you know exactly where the phone number is — it's whatever comes after `Phone Number :`. **The right approach is label:value extraction as the primary method for the form portion, with NER reserved for the one genuinely free-text field (the incident description).** This is also a closer match to what real Indian FIRs look like — they're statutory forms under Section 154 CrPC with fixed fields, not free-flowing prose either. See Prompt #3.

### 1.2 What's linked to what, precisely — this is the ground truth your entity-resolution pipeline should reconstruct

For any of the top-50 syndicate members: same person → one FIR (name, phone, IMEI/IMSI, vehicle reg/VIN, address) → that same phone number appears in their own CDR file *and* in up to several other syndicate members' CDR files (since the CSVs are per-caller, the same call can appear as a mention in more than one person's file) → that same full name string appears in transaction files as sender or receiver. Nothing carries an explicit foreign key across these three formats except the phone number (CDR↔CDR) and the exact name string (transaction↔transaction) — resolving a phone number or a transaction-name back to the *Person* who owns it, and merging that with the *Person* extracted from their FIR, is exactly the entity-resolution + ownership-edge job CrimeNet's schema is designed for. It isn't automatic; someone (the import pipeline) has to actually call `resolveExtractedPersons` and create `Ownership` edges for phones/accounts, or you'll end up with orphaned `Phone`/`BankAccount` nodes in the graph with no `Person` attached.

---

## 2. Gap analysis — can CrimeNet ingest this today?

| Data type | Can CrimeNet ingest it right now? | Why |
|---|---|---|
| English FIR PDFs | Partially | `parsers/pdf/` exists and will extract text, but it feeds generic NER over the whole document including the labeled fields, which is the wrong tool for that part (§1.1). |
| Hindi/Gujarati/Marathi FIR PDFs | No | `ner-service` only loads spaCy's `en_core_web_sm`. Devanagari/Gujarati script will not tokenize into anything useful — it won't crash, it'll just silently return near-zero entities, which is worse than an error because nobody notices. |
| CDR CSVs | No | `parsers/registry.ts` has a MIME-type-to-extension map entry for `.csv` but **no parser is ever registered for `text/csv`** — only `pdf/`, `image/`, `doc/` self-register in `parsers/index.ts`. Uploading a CDR CSV through the existing evidence pipeline throws `No parser registered for MIME type "text/csv"`. |
| Transaction CSVs | No | Same reason. Also: even if parsed as generic text, `CallRecord`/`Transaction` in `schema.prisma` require `callerPhoneId`/`calleePhoneId` and `fromAccountId`/`toAccountId` — actual foreign keys to `Phone`/`BankAccount` rows, not raw numbers. You cannot populate these tables by treating a CDR as "just another document to chunk and embed"; it needs a real structured importer. |
| Person face photos | Mostly | `face-recognition-service` exists and can embed/match a face. What's missing is the auto-association step: nothing currently reads the `<FIRNumber>_<name>.jpg` filename convention to link an uploaded photo straight to the Person from that specific FIR — today that link would have to be made by hand. |

`EvidenceSourceType.CDR` and `EvidenceSourceType.BANK_STATEMENT` are already sitting in `schema.prisma` (lines 526-534) with nothing producing them — confirms this was designed for, just never finished.

---

## 3. The new feature — guardrailed NLQ read+write agent with multimodal input

### 3.1 What you're describing, in the terms the research below uses

- "Prompt the inspector before any change via Cypher" = **human-in-the-loop tool approval**.
- "Search each file and match that person's details" instead of literal text = **entity-resolution-first query grounding** (resolve "John Doe" to a canonical `Person.id` via the existing fuzzy/phonetic/alias pipeline *before* anything touches Cypher, instead of generating `WHERE p.fullName CONTAINS 'john doe'`).
- "Within case 003" = **hard case-scoping** on every tool call, not just a Cypher `WHERE caseId = ...` clause the LLM might forget — enforced by code the same way `station-scope.middleware.ts` already enforces it for REST routes.
- "Image, CDR data, and anything" fetched from vector DB + Postgres + graph DB = **multi-tool agentic retrieval**, one orchestrating agent with several typed tools, not three separate chat features.

### 3.2 Why LangGraph's `interrupt()` is the right primitive (not a custom approval queue)

LangGraph — already a dependency (`@langchain/langgraph@^1.4.15`), already driving the read-only NL-query pipeline via `StateGraph` in `query-graph.service.ts` — has a built-in pause-for-human primitive: calling `interrupt(payload)` inside a graph node freezes execution, persists the full graph state to a checkpointer, and returns `payload` to the caller. The graph resumes later via `Command({ resume: value })`, using the same `thread_id`, and `value` becomes the return value of the `interrupt()` call inside the node — so the node that was about to run a Cypher mutation simply doesn't continue past that line until a human says so. This is available in `@langchain/langgraph` for JS/TS identically to the Python API, not a Python-only feature. It needs a persistent checkpointer (`MemorySaver` is fine for local dev, a Postgres-backed checkpointer is the production equivalent — check what's importable for JS before committing to a specific package name, since this ecosystem moves fast).

This means: **you don't build a custom "pending approval" queue table and polling mechanism.** You add one `interrupt()` call in the LangGraph pipeline, right before the write-tool node executes, and a `thread_id` per chat session. The frontend already needs a "waiting for your approval" state either way — LangGraph just makes that state durable and resumable instead of something you invent from scratch.

### 3.3 Why the write path needs its *own*, narrower validator — not a relaxed version of the read one

The existing read path (`cypher-generator.service.ts`) already does the right defense-in-depth for reads: `session.executeRead()` (rejects writes at the protocol level), a forbidden-clause denylist, schema-grounding against `GRAPH_SCHEMA`, a timeout, a row cap. None of that transfers directly to a write path, because a write path's job is the opposite: it needs to *allow* a specific, narrow set of write clauses while still rejecting everything else. Two things from the research matter here:

1. **Only `MERGE`, never bare `CREATE`.** `MERGE` is idempotent — re-running the same proposed edge twice does nothing the second time, which matters a lot when an inspector might retry an approval after a network hiccup. `CREATE` will happily duplicate the edge.
2. **The write tool should never invent new node identities.** New `Person`/`Phone`/`BankAccount` nodes come from the entity-resolution pipeline you already have (§1.2), which does fuzzy/phonetic matching and confidence scoring before anything is created. A write-proposal agent that can `MERGE (p:Person {fullName: $name})` on arbitrary LLM-extracted text bypasses all of that and recreates the exact "flood the table with near-duplicate people" bug Prompt #4 from the last audit just fixed for the ingestion path. The write tool's *only* allowed shape is: relationship edges between two node IDs that a prior read/resolution step already confirmed exist. No new nodes, no arbitrary property `SET` on existing nodes, no `DELETE` ever.

Neo4j Community Edition (what CrimeNet runs, per `docker-compose.yml`'s `neo4j:5-community` image) doesn't have Enterprise's fine-grained role-based write privileges, so this narrow allowlist has to be enforced in application code — it can't be pushed down to a database role the way Neo4j's own LangChain integration docs recommend for a fully productionized setup. Layer it as: human approval (can't execute at all without it) → code-level pattern allowlist (only specific MERGE shapes) → full audit log entry recording who approved what and the before/after state.

### 3.4 Multimodal input, concretely

"Give the agent an image" → classify the upload, don't guess from the chat text. An image goes to `face-recognition-service` (already exists) for embedding + candidate match against the case's known Persons via the existing Pinecone face index; results come back as candidates with confidence scores, presented in chat as "this looks like it might be `<Person>` (confidence X%) — link this photo to them?" — which is itself a write proposal, gated the same way as everything else. A pasted/uploaded CDR or transaction CSV goes through the new structured importer (Prompt #1/#2) in preview mode: parsed, entity-resolved, shown as "this will create N call edges and resolve to M existing people, K new pending-review candidates — proceed?" before anything is written. Free-text questions go through the existing (now entity-resolved, case-scoped) read pipeline. One agent, three tool families, one shared approval gate for anything that writes.

---

## 4. Research grounding for the above (what I actually read before writing this)

- **LangGraph human-in-the-loop**: `interrupt()` pauses a node and serializes state to a checkpointer; `Command({ resume })` resumes it, with the resume value becoming the `interrupt()` call's return value inside the node. Requires a checkpointer (`MemorySaver` for dev; a Postgres-backed one for production — "LangGraph does not expire frozen threads automatically," so an abandoned approval needs your own TTL/cleanup logic, not something LangGraph gives you for free). Confirmed as JS/TS-native via `@langchain/langgraph`'s own docs (`docs.langchain.com/oss/javascript/langgraph/interrupts`), not a Python-only feature.
- **Cypher write safety**: Neo4j's own LangChain integration documentation explicitly warns that a graph-QA chain's DB credentials should be "narrowly-scoped to only include necessary permissions," specifically because an LLM-driven chain "may attempt commands that would result in deletion, mutation of data if appropriately prompted." FalkorDB's GraphRAG storage layer (a comparable production system) writes exclusively via batched `MERGE` (never bare `CREATE`, specifically because `MERGE` is idempotent and safe to retry), sanitizes labels/relationship types before interpolating them into Cypher, and explicitly filters out nodes with `None`/empty IDs to guard against "phantom nodes... from bad LLM extraction." All three of these map directly onto Prompt #9 below.
- **Multilingual NER for Indian languages**: `ai4bharat/IndicNER` (MIT-licensed, HuggingFace `transformers`) is a `bert-base-multilingual-uncased` model fine-tuned on the Naamapadam dataset, covering 11 Indian languages including Hindi, Gujarati, and Marathi specifically. It's a standard `transformers` token-classification model, which drops into the existing Python/FastAPI `ner-service` alongside spaCy rather than requiring a new stack.
- **Agentic multi-tool retrieval**: the consistent pattern across current agentic-RAG writeups is one orchestrating agent that routes to different tools per sub-question — vector search for semantic/narrative content, structured DB queries for exact facts, with the agent evaluating whether what it retrieved actually answers the question before responding, rather than a single fixed retrieval step. This is architecturally what CrimeNet's HyDE→CorrectiveRAG→LangGraph pipeline already does for text; the new work is adding graph-read, graph-write-proposal, image-match, and CSV-import as more tools in the same agent's toolbox, not a parallel system.

---

## 5. The Antigravity prompt series

Thirteen prompts. Give them to Antigravity one at a time, in this order — later ones depend on earlier ones landing. **Every prompt below ends with an explicit instruction to stage and commit before finishing**, with a detailed commit message, so nothing needs re-explaining in the next prompt.

---

### Prompt #1 — Structured CSV import framework + CDR importer

```
You're working on CrimeNet (Bun/TypeScript/Express backend, Prisma/Postgres, Neo4j). This is the first of a series of commits adding support for ingesting Call Detail Record (CDR) and bank-transaction CSV evidence, which the platform's data model already anticipates but nothing currently implements.

CURRENT STATE:
- server/src/parsers/registry.ts resolves MIME types and dispatches to a registered FileParser, but only pdf/, image/, and doc/ parsers self-register (server/src/parsers/index.ts). There is no parser for 'text/csv' — uploading a CSV through the existing evidence pipeline throws "No parser registered for MIME type text/csv".
- server/prisma/schema.prisma already defines EvidenceSourceType.CDR (line ~528) and a CallRecord model (line ~368) with callerPhoneId/calleePhoneId as required foreign keys to a Phone model — NOT raw phone number strings. Nothing in the codebase currently populates CallRecord from an uploaded file; the only thing that creates CallRecord rows today is server/scripts/seed-graph.ts, which uses entirely synthetic in-memory data, not a real upload.
- server/src/graph/writer/call.writer.ts already has syncCallEdge(), which MERGEs Phone nodes and a CALLED edge into Neo4j given already-resolved Postgres IDs — reuse this, don't reimplement graph writing.
- server/src/services/entity-resolution.service.ts's resolveExtractedPersons() already does fuzzy/phonetic/blocking-based person matching and threading of caseId/evidenceFileId (confirm this by reading the file — it was recently extended to accept these params).
- The evidence upload flow (server/src/controllers/evidence.controller.ts, described in its own file-header comment) is: validate → verify Case → hash file → upload to R2 → create EvidenceFile row → fire an `source/created` Inngest event → an async pipeline step (find it — likely in server/src/inngest/) picks up the event and calls rawChunk() from the parser registry, then does NER/embedding. CSV evidence needs a DIFFERENT async pipeline step than the document-chunking one, because a CDR/transaction file isn't meant to become vector-embedded narrative chunks — it's meant to become structured rows.

Real CDR CSV format from the reference test dataset (github.com/MEHULARORA11/Synthetic_Data_Generator), column order fixed:
record_id,calling_number,called_number,imsi,imei,call_type,start_time,end_time,duration_sec,cell_id,term_cause,charge_usd
Example row: CDR98210477,+10969889966,+10974854029,571509663133446,08-959896-710077-4,MTC,2026-08-28 03:51:07,2026-08-28 04:03:38,751,310-410-2929-1283,31,1.1265
call_type is one of MOC (outgoing voice), MTC (incoming voice), SMS_MO (outgoing SMS), SMS_MT (incoming SMS). Real-world CDR exports from different telecom providers WILL use different column names/orders/date formats than this — do not hardcode assumptions beyond what's described below; build the column mapping as a configurable/detectable layer, not a fixed positional parse, so a differently-shaped real CDR export can be supported later by adding a new column-mapping profile rather than rewriting the parser.

TASK:
1. Add a new parser category server/src/parsers/csv/ with a self-registering FileParser for 'text/csv' (register it in server/src/parsers/index.ts alongside the existing three). Unlike the doc/image/pdf parsers (which produce ParsedChunk[] for embedding), a CSV parser's job here is structural: parse into an array of typed row objects, not prose chunks. Look at server/src/parsers/types.ts's FileParser interface — if its `parse()` signature is locked to returning ParsedChunk[] for prose chunking, don't force CSV data through that same shape; instead, add a new, parallel entry point specifically for structured tabular data (e.g. `parseStructuredCsv(buffer, options): Promise<Record<string,string>[]>`), exported from the same parsers/ barrel, used by a different part of the ingestion pipeline than rawChunk(). Use a real CSV parsing library that correctly handles quoted fields containing commas (papaparse is already available per this project's frontend artifact tooling conventions if you want the same library both places, or any well-maintained Bun-compatible CSV parser — pick one, add it to server/package.json, don't hand-roll comma-splitting).

2. Define a column-mapping abstraction: a CdrColumnMapping interface (callingNumberColumn, calledNumberColumn, callTypeColumn, startTimeColumn, durationColumn, imsiColumn, imeiColumn, etc.) with one concrete implementation matching the exact CDR CSV format described above (name it something like DEFAULT_CDR_MAPPING). The importer function takes a mapping as a parameter (defaulting to DEFAULT_CDR_MAPPING) rather than hardcoding column names inline, specifically so a second telecom provider's differently-shaped export can be supported later by adding a new mapping object, not by rewriting parsing logic.

3. Create server/src/services/cdr-import.service.ts with an importCdrFile(buffer, caseId, evidenceFileId, mapping?) function that:
   a. Parses the CSV via the new structured parser.
   b. For each row, upserts (Prisma upsert, matched on phone number — check if a Phone model with a unique constraint on `number` already exists in schema.prisma; if the unique constraint isn't there, this is exactly the kind of small schema addition worth doing as part of this commit, with a migration) a Phone record for both the calling and called number, storing imsi/imei on first-seen if present.
   c. Runs entity resolution: for each newly-seen phone number in this file, don't assume it belongs to a known Person — a raw CDR alone doesn't tell you whose phone it is. That link only exists when some OTHER evidence (an FIR listing that phone number under a named person, per Prompt #3) has already established it, or gets established later. So: create the Phone node regardless, and only create an Ownership edge to a Person if a Person already exists in this case whose known phone number (from prior FIR extraction) matches. Do NOT invent a new Person for a bare phone number appearing only in a CDR — that's exactly the kind of ungrounded entity creation Prompt #9 later in this series exists to prevent, so don't introduce a new instance of the same problem here.
   d. Creates a CallRecord row per CSV row (caseId, callerPhoneId, calleePhoneId, occurredAt from start_time, durationSeconds, sourceEvidenceId = the evidenceFileId, reliability = SourceReliabilityTier.MEDIUM as a sensible default for an uploaded CDR export — check source-reliability.service.ts's existing SourceType-based scoring and use it properly rather than a bare hardcoded tier if that function already covers CDR-type evidence).
   e. Calls the existing syncCallEdge() from graph/writer/call.writer.ts for each created CallRecord, so Neo4j stays in sync with Postgres the same way the rest of the system already does it.
   f. Returns a summary object: { phonesCreated, phonesMatchedToExistingPerson, callRecordsCreated, rowsSkipped (with reasons) } — this return shape matters because a later commit (Prompt #11) needs to show this summary to an inspector as a preview before committing to the import.
   g. Wrap steps b-e in a single Prisma transaction per reasonably-sized batch (don't do 600 individual awaited round-trips — batch inserts where Prisma allows it, e.g. createMany for CallRecord after all Phone upserts are resolved) so a failure partway through doesn't leave the case half-imported.

4. Wire this into the evidence ingestion pipeline: find where the `source/created` Inngest event is handled (server/src/inngest/, look for the existing document-chunking step), and add a branch — when EvidenceFile.sourceType === 'CDR', call importCdrFile() instead of the document-chunking/NER/embedding path. A CDR file should NOT also go through rawChunk()/NER — it's structured data, not narrative text to search semantically.

5. Add an integration-shaped unit test (mocking Prisma and neo4jDriver, following the pattern already established in the test suite for other Prisma-touching services) for cdr-import.service.ts covering: a normal import creates the right number of Phone/CallRecord rows, a phone number that matches an existing Person's known number gets an Ownership edge rather than an orphan Phone, and a malformed row (missing required column) is skipped and reported rather than crashing the whole import.

Do NOT touch anything under server/src/nl-query/ or server/src/graph/analytics/ in this commit — out of scope.

ACCEPTANCE CRITERIA:
- Uploading a CDR CSV with EvidenceSourceType.CDR through the existing evidence-upload flow results in Phone and CallRecord rows in Postgres and matching CALLED edges in Neo4j, without going through the document-chunking/NER pipeline.
- A phone number with no matching Person anywhere in the case produces an unowned Phone node, not a fabricated Person.
- Malformed rows are reported, not silently dropped with no trace.

When you're done and the acceptance criteria above are verifiably met (tests pass, `bun run build` succeeds), stage all changes and commit with:

git add -A && git commit -m "feat(ingestion): add structured CSV parser framework and CDR importer

- New text/csv parser registered in parsers/registry.ts alongside pdf/image/doc,
  producing typed row objects via a configurable column-mapping abstraction
  (CdrColumnMapping) rather than positional/hardcoded parsing, so a differently
  -shaped real-world CDR export can be supported by adding a mapping, not a rewrite.
- cdr-import.service.ts: parses a CDR CSV, upserts Phone rows, links to an existing
  Person only when a prior evidence source already established phone ownership
  (never fabricates a Person from a bare phone number), creates CallRecord rows
  with sourceEvidenceId provenance and a SourceReliabilityTier, and syncs CALLED
  edges into Neo4j via the existing call.writer.ts.
- Wired into the source/created Inngest pipeline: EvidenceSourceType.CDR now routes
  to the structured importer instead of the document/NER chunking path.
- Batches DB writes per import to avoid partial-import states on failure.
- Tests cover normal import, phone-to-existing-Person linkage, and malformed-row handling."
```

---

### Prompt #2 — Bank-transaction CSV importer (same framework, second instantiation)

```
You're working on CrimeNet. This follows Prompt #1 (CSV import framework + CDR importer) — that must be committed first; this commit reuses its parser registration and column-mapping pattern rather than duplicating it.

CURRENT STATE: same as Prompt #1's description, plus: schema.prisma's Transaction model (line ~390) requires fromAccountId/toAccountId as foreign keys to a BankAccount model, has amount as a Decimal, and EvidenceSourceType.BANK_STATEMENT already exists in the enum with nothing producing it. server/src/graph/writer/transaction.writer.ts already has syncTransactionEdge() for writing TRANSFERRED_TO edges into Neo4j given resolved Postgres IDs — reuse it.

Real transaction CSV format from the reference test dataset (github.com/MEHULARORA11/Synthetic_Data_Generator):
Transaction_ID,Timestamp,Sender_Name,Sender_Account,Sender_IFSC,Receiver_Name,Receiver_Account,Receiver_IFSC,Amount,Channel,UTR_Ref,Narration
Example: TXN984210958IN,2026-06-04 02:29:12,Mademoiselle Lilly Roussel,689109155743,UTIB0007781,Mr Ray Day,587196793514,UTIB0006610,381980.20,UPI,UPI607311000958,RENTAL ADVANCE TO MR RAY DAY

CRITICAL DIFFERENCE FROM CDR: this format links to people by exact NAME STRING (Sender_Name/Receiver_Name), not by an account number that could independently exist without a name. This means transaction import needs to run entity resolution against the name at import time (not defer it the way CDR defers phone-to-person linking), because the account number alone tells you nothing — the name is the only signal you have about whose account it is.

TASK:
1. Reuse the parsers/csv/ infrastructure from Prompt #1 — do not create a second CSV parser registration (MIME type 'text/csv' is already registered; that registration is format-agnostic, it just returns raw row objects). Define a TransactionColumnMapping interface mirroring CdrColumnMapping's pattern, with a DEFAULT_TRANSACTION_MAPPING matching the columns above.

2. Create server/src/services/transaction-import.service.ts with an importTransactionFile(buffer, caseId, evidenceFileId, mapping?) function that:
   a. Parses the CSV.
   b. For each row, upserts a BankAccount record for both sender and receiver (matched on account number + IFSC together, since account numbers alone aren't guaranteed globally unique across different banks — check whether BankAccount has a suitable unique constraint in schema.prisma; add one via migration if it's missing, matching the style of whatever constraint Prompt #1 added to Phone).
   c. For each of Sender_Name and Receiver_Name, call the existing resolveExtractedPersons() from entity-resolution.service.ts (passing caseId/evidenceFileId, matching the signature it was already extended to accept) to resolve or create the corresponding Person, THEN create/update an Ownership edge from that Person to the BankAccount. Unlike Prompt #1's CDR importer, this SHOULD resolve/create Person records from the name, because — unlike a bare phone number — a name is exactly the kind of signal entity-resolution is designed to consume, and running it here is what actually builds out the corroborating evidence entity-resolution.service.ts's SECONDARY_SIGNAL scoring was designed for (shared account across cases/sources boosting confidence — check if that's already implemented per the previous audit's Prompt #5; if it is, this importer is a real source of the corroboration signal it consumes).
   d. Creates a Transaction row per CSV row (caseId, fromAccountId, toAccountId, amount, occurredAt, sourceEvidenceId, reliability — same SourceReliabilityTier pattern as Prompt #1).
   e. Calls syncTransactionEdge() to mirror into Neo4j.
   f. Returns the same shape of summary object as Prompt #1's CDR importer (accountsCreated, personsResolvedOrCreated, transactionsCreated, rowsSkipped) for consistency, since Prompt #11 will present both through the same preview UI.
   g. Same batching/transaction discipline as Prompt #1.

3. Wire EvidenceSourceType.BANK_STATEMENT into the same Inngest routing branch added in Prompt #1, alongside CDR.

4. Add tests mirroring Prompt #1's test coverage: normal import, name resolving to an existing Person vs. creating a new pending one, malformed-row handling, and specifically a test that two transaction files both mentioning "Mr Ray Day" resolve to the SAME Person (not two separate ones) when imported into the same case — this is the exact duplicate-Person failure mode the previous audit's entity-resolution fix (Prompt #4 from that series) addressed for repeated mentions within a case; this importer needs to actually exercise that fixed code path correctly, not bypass it.

Do not modify cdr-import.service.ts in this commit beyond what's needed to share the column-mapping pattern — if you find genuine duplicate logic between the two importers (batching, summary-object shape), it's fine to extract a small shared helper, but don't do a large refactor of Prompt #1's work here.

ACCEPTANCE CRITERIA:
- Uploading a transaction CSV creates BankAccount + Transaction rows and TRANSFERRED_TO edges in Neo4j.
- The same person named in two different uploaded transaction files within the same case resolves to one Person, not two.
- Malformed rows are reported, not silently dropped.

When done and acceptance criteria are met, stage and commit:

git add -A && git commit -m "feat(ingestion): add bank-transaction CSV importer sharing the CSV parser framework

- transaction-import.service.ts: parses a transaction CSV via the parsers/csv/
  framework from the CDR importer commit, upserts BankAccount rows, and —
  unlike the CDR importer — actively runs resolveExtractedPersons() against
  Sender_Name/Receiver_Name at import time, since a bank transaction's only
  identity signal is the name string (no separate identifying record like a
  phone number to defer to). Creates Ownership edges Person->BankAccount.
- Creates Transaction rows with sourceEvidenceId provenance and reliability
  tier, syncs TRANSFERRED_TO edges into Neo4j via the existing writer.
- EvidenceSourceType.BANK_STATEMENT now routes to this importer in the
  ingestion pipeline, alongside CDR from the previous commit.
- Tests confirm the same name mentioned across multiple transaction files in
  one case resolves to a single Person, not duplicates."
```

---

### Prompt #3 — Two-tier FIR extraction: structured label:value fields + narrative-only NER

```
You're working on CrimeNet (server: Bun/TypeScript; ner-service: Python/FastAPI/spaCy).

CURRENT STATE: the document ingestion pipeline runs every parsed PDF/doc chunk through ner-service's /extract endpoint (generic spaCy en_core_web_sm entity spotting) regardless of the document's internal structure. Real FIR-style documents — including the reference test set at github.com/MEHULARORA11/Synthetic_Data_Generator/pdfs-english/ — are mostly a fixed-format LABELED FORM: numbered sections, each field as "Label : value" on its own line (e.g. "Full Name : Mrs Conchita Delgado", "Phone Number : +16519730442", "Vehicle Registration No. : OY67AZX"), with only the "Incident Description" portion being actual free-flowing narrative prose. Running generic NER over the whole document treats a reliably-labeled field the same as an ambiguous mention buried in a paragraph, which throws away the one big advantage a structured form gives you: you know exactly what a given piece of text IS before you even look at its content.

TASK:
1. Create server/src/parsers/doc/extract-structured-fields.ts (or wherever fits best alongside the existing pdf/doc extraction code — check extract-pages.ts and extract-doc.ts's existing patterns for where raw extracted text becomes available before chunking, and hook in there) implementing a label:value extractor:
   - Given the raw extracted text of a document, split into lines, and for each line matching the pattern `<label text> : <value>` (colon-separated, allowing for the label containing spaces and mixed-language punctuation — Hindi/Gujarati/Marathi labels use the same ASCII colon `:` as a separator per the reference PDFs, confirm this holds by checking actual extracted text from a non-English sample before assuming it), extract (label, value) pairs.
   - Maintain a FIELD_LABEL_MAP: a table mapping recognized label text (in each of English, Hindi, Gujarati, Marathi — pull the actual label strings by extracting text from one sample PDF per language from the reference generator repo rather than guessing translations) to canonical field names your system understands: fullName, phoneNumber, email, dateOfBirth, address, imei, imsi, vehicleType, vehicleRegistrationNumber, vehicleIdentificationNumber, firNumber, systemUserId. Unrecognized labels are kept as raw key:value metadata rather than silently dropped — you want to know a new field type showed up even if you don't have special handling for it yet.
   - Return a structured object: { recognizedFields: Record<CanonicalFieldName, string>, unrecognizedFields: Record<string,string>, narrativeText: string } — narrativeText is whatever text does NOT match the label:value line pattern (this is your actual free-text content, primarily the incident description section).

2. Change the ingestion pipeline so that:
   - recognizedFields.fullName, phoneNumber, vehicleRegistrationNumber, etc. feed DIRECTLY into the entity-resolution / Phone / Vehicle creation logic as structured, high-confidence data — NOT run through NER first. A phone number extracted from a clearly-labeled "Phone Number :" field should be trusted at a higher confidence tier than one NER happens to spot floating in prose (check source-reliability.service.ts / resolution-confidence.ts for where confidence tiers are assigned, and give structured-field extractions a distinctly higher default confidence than narrative-NER extractions — this is a real, justified difference, not an arbitrary one).
   - Only narrativeText goes through ner-service's existing /extract call, same as before — this is now a smaller, more honestly-scoped job for NER (finding entities in the genuinely free part of the document) instead of the whole document.
   - If the label:value extractor finds NO recognizable field:value lines at all (i.e., this document isn't a structured form — a real, messier witness statement or handwritten-then-OCR'd report, which is exactly the "real case data is more unstructured" scenario you need to handle), fall back to running the ENTIRE document through NER as narrativeText, exactly like today's behavior. This fallback path is what keeps the system working on genuinely unstructured input — the structured-field path is an enhancement for documents that have structure to exploit, not a replacement for handling documents that don't.

3. Persist recognizedFields and unrecognizedFields alongside the existing extractedEntities column pattern on CaseNarrativeEmbedding (or wherever NER results are currently persisted — check the recent "persist NER-extracted entities to Postgres" commit for the exact existing shape and extend it consistently rather than inventing a parallel storage location).

4. Add tests: a sample structured FIR (construct a small fixture string mimicking the label:value pattern, don't depend on fetching an actual PDF from another repo in the test) correctly separates recognized fields from narrative text; a document with no label:value lines correctly falls through to whole-document NER; an unrecognized label is preserved rather than dropped.

ACCEPTANCE CRITERIA:
- A structured FIR-style PDF gets its person/phone/vehicle details extracted directly and accurately from labeled fields, at a higher confidence tier than narrative NER would give the same data.
- A genuinely unstructured document (no colon-labeled lines) still gets full NER coverage exactly as before — nothing regresses for non-form documents.
- Both English and non-English (Hindi/Gujarati/Marathi) labeled forms are recognized, using label strings actually verified against real sample output, not assumed translations.

When done and criteria are met, stage and commit:

git add -A && git commit -m "feat(nlp): add structured label:value field extraction for form-style evidence documents

- New extract-structured-fields.ts: parses 'Label : value' lines out of extracted
  document text against a multilingual FIELD_LABEL_MAP (English/Hindi/Gujarati/
  Marathi labels verified against real sample PDFs, not assumed translations).
  Unrecognized labels are preserved as metadata, not dropped.
- Ingestion pipeline now feeds recognized structured fields (name, phone, vehicle
  reg, etc.) directly into entity-resolution at a higher confidence tier than
  narrative NER, and only runs ner-service against the genuinely free-text
  remainder (the narrative/incident-description portion).
- Documents with no recognizable label:value structure fall through to full-
  document NER exactly as before — this is additive for structured forms, not
  a replacement for handling genuinely unstructured real-world documents.
- Tests cover: structured-form extraction, fallback-to-full-NER for unstructured
  input, and preservation of unrecognized field labels."
```

---

### Prompt #4 — Multilingual NER (Hindi/Gujarati/Marathi) in ner-service

```
You're working on CrimeNet's ner-service (Python/FastAPI, currently spaCy en_core_web_sm only). This follows Prompt #3 — after that commit, ner-service only receives genuinely free-text narrative content, which makes this commit's job (making that extraction multilingual) more tightly scoped than it would have been against whole documents.

CURRENT STATE: ner-service/main.py loads a single spaCy model (en_core_web_sm) and applies it to whatever text /extract receives, with no language detection. Text in Hindi, Gujarati, or Marathi script will not tokenize meaningfully through an English-only model — it silently returns near-empty results rather than erroring, which is a worse failure mode than a clear error because nobody notices the extraction quietly did nothing.

TASK:
1. Add language detection as the first step in /extract: use a lightweight, dependency-light library (fasttext's language-identification model, or `langdetect`/`lingua` — pick whichever has the best accuracy-to-footprint ratio for short-to-medium text snippets specifically, check current library recommendations rather than assuming one from memory, since this space changes) to classify the incoming text as English vs. one of the supported Indian languages vs. unsupported/other.

2. Add ai4bharat/IndicNER (HuggingFace `transformers`, MIT-licensed, bert-base-multilingual-uncased fine-tuned on the Naamapadam dataset, covering Assamese/Bengali/Gujarati/Hindi/Kannada/Malayalam/Marathi/Oriya/Punjabi/Tamil/Telugu) as a second model, loaded alongside the existing spaCy model at startup (not lazily per-request — model loading is expensive, keep the existing startup-load pattern spaCy already uses). Add `transformers` and `torch` to requirements.txt if not already present (torch is a large dependency — check requirements.txt first, InsightFace in face-recognition-service likely already pulls in a numeric-computing stack, but ner-service may not currently have torch; note the image size/build time impact in a comment, this is a real tradeoff worth documenting, not hiding).

3. Route based on detected language: English text → existing spaCy pipeline unchanged. Hindi/Gujarati/Marathi (and the other 8 IndicNER-supported languages, no reason to arbitrarily exclude them if you're loading the model anyway) → IndicNER pipeline. Anything else undetected/unsupported → run through spaCy anyway (best-effort — an English model may still catch some entities in mixed-language text) AND flag the response with a field like `languageSupport: 'unsupported'` so the calling code (and eventually the inspector-facing UI) knows this extraction is low-confidence for a real reason, not silently treated as equally reliable as a fully-supported-language extraction.

4. Normalize IndicNER's output token-classification labels (check its actual label schema — it won't be identical to spaCy's PERSON/ORG/GPE/etc. scheme) into the SAME response shape /extract already returns, so the TypeScript side (server/src/nlp/ client) needs zero changes to consume either model's output — the language routing and label normalization should be entirely internal to ner-service.

5. Update the /extract response to include a `detectedLanguage` field regardless of which model handled it, since this is useful provenance for an investigator to see, and update the input length limit (added in a previous security commit) to account for the fact that transformer-based token classification has different practical length/latency characteristics than spaCy — verify the existing MAX_TEXT_LENGTH constant is still reasonable for IndicNER's typical latency, adjust if you find it isn't, and say why in a comment if you change it.

6. Add tests (pytest, matching whatever test setup — or lack of one — currently exists in ner-service; if there's no Python test infra at all yet, add a minimal one using FastAPI's TestClient) covering: English text routes to spaCy, a Hindi sample routes to IndicNER and returns at least one recognizable entity, an unsupported-language sample is flagged rather than silently mishandled.

ACCEPTANCE CRITERIA:
- A Hindi/Gujarati/Marathi narrative snippet returns real extracted entities, not near-empty results.
- English extraction quality/behavior is completely unchanged.
- The TypeScript caller's contract with ner-service doesn't need to change — same response shape, new optional fields only.
- Detected language and support-status are visible in the response for downstream confidence scoring.

When done and criteria are met, stage and commit:

git add -A && git commit -m "feat(ner-service): add multilingual NER via IndicNER for Hindi/Gujarati/Marathi (+8 more Indic languages)

- Added language detection as the first step of /extract; English routes to the
  existing spaCy pipeline unchanged, detected Indic languages route to a newly-
  loaded ai4bharat/IndicNER transformer model (11-language coverage, MIT
  licensed), unsupported/undetected languages get a best-effort spaCy pass
  flagged with languageSupport: 'unsupported' rather than silently treated as
  equally reliable.
- IndicNER's label schema is normalized into the same response shape /extract
  already returns — no changes needed on the TypeScript caller side.
- Response now includes detectedLanguage for downstream confidence scoring.
- Addresses a real gap: prior to this, non-English FIR narratives (a real part
  of the target deployment's actual document mix) silently returned near-empty
  extraction results with no indication anything had gone wrong."
```

---

### Prompt #5 — Image evidence ingestion with auto face-to-FIR linking

```
You're working on CrimeNet (Bun/TypeScript backend, face-recognition-service in Python).

CURRENT STATE: face-recognition-service can embed and match faces (POST /detect-and-embed). What's missing is an automatic association step for the specific but common case where an uploaded photo's filename or accompanying metadata already tells you which FIR/person it belongs to (the reference test dataset at github.com/MEHULARORA11/Synthetic_Data_Generator names images `<first8ofUserId>_<safename>.jpg`, where the 8-char hex prefix is the SAME value printed as the "FIR Number" field inside that person's own FIR PDF — a strong, pre-existing link that today would have to be made by hand).

TASK:
1. In the evidence upload flow for EvidenceSourceType.PHOTO, add a filename-pattern check: if the uploaded filename matches a recognizable `<hexOrAlphaNumId>_<name>.<ext>` pattern, extract the prefix and search for an existing Case/Person whose known FIR-number-derived identifier matches it (check what CrimeNet actually uses as its own FIR-number field/format on Case or Person — it may not be an exact match to this specific synthetic dataset's convention, in which case treat this as a CONFIGURABLE pattern-matcher, not a hardcoded assumption tied to one dataset's naming scheme, the same way Prompt #1's column mapping avoided hardcoding one CSV shape).
2. When a filename-based candidate match is found, still run it through the actual face-embedding pipeline (never skip biometric verification just because a filename matched — a filename convention is a HINT for where to look, not proof of identity) and present it as a high-priority candidate in the existing face-match confirm/reject flow (server/src/controllers/face-recognition.controller.ts already has confirmFaceMatch/rejectFaceMatch — reuse this exact pattern, don't invent a new one) rather than auto-confirming anything. No image-to-person link should ever be created without going through that existing confirm step.
3. When no filename hint exists (the normal, real-world case — most uploaded evidence photos won't have a helpful naming convention), fall back to today's behavior: pure embedding-based candidate matching against the case's existing Persons, unchanged.
4. Add a test: a filename matching the recognizable pattern produces a higher-priority pending candidate than pure embedding similarity would alone, but still requires confirmFaceMatch to actually create the link — verify no code path can create a Person-photo association without going through the confirm endpoint.

ACCEPTANCE CRITERIA:
- An uploaded photo with a recognizable filename convention gets surfaced as a strong candidate quickly, but ALWAYS still requires human confirmation via the existing confirm/reject flow before any link is created.
- Photos without any such filename hint work exactly as they do today.

When done and criteria are met, stage and commit:

git add -A && git commit -m "feat(face-recognition): surface filename-hinted candidate matches, never auto-confirm

- Evidence photo uploads are now checked against a configurable filename
  pattern for a pre-existing case/person identifier hint (e.g. a shared
  ID prefix between an image filename and that person's FIR record).
- A filename hint is used only to prioritize a candidate for review — actual
  face embedding/matching still runs unconditionally, and linking a photo to
  a person still requires going through the existing confirmFaceMatch/
  rejectFaceMatch endpoints. No code path can create the association without
  explicit human confirmation.
- Photos with no filename hint behave exactly as before (pure embedding match)."
```

---

### Prompt #6 — End-to-end case-assembly import for folder-shaped test datasets

```
You're working on CrimeNet. This follows Prompts #1-#5 — all must be committed first, since this commit orchestrates them.

CONTEXT: the reference synthetic test dataset (github.com/MEHULARORA11/Synthetic_Data_Generator) produces a folder structure: pdfs-english/ (+ pdfs-hindi/, pdfs-gujrati/, pdfs-marathi/), cdrs/*.csv, transactions/*.csv, user-images/*.jpg — 1000 FIRs total, but only the FIRST 50 (by the generator's own internal ordering) have any CDR/transaction file, forming one genuinely interconnected network; the other 950 are single-incident, no-network FIRs. Uploading all 1000 into one Case would bury the one interesting connected network in 950 unrelated single-victim incidents, making the graph-analysis features (centrality, community detection) demo poorly, since almost the entire node set would have degree zero or one.

TASK: build an admin-only bulk-import capability (a script under server/scripts/, e.g. import-folder-dataset.ts, run via `bun run scripts/import-folder-dataset.ts <path>` — NOT a public HTTP endpoint, this is an operator tool, not something exposed to the regular app) that:

1. Takes a root folder path matching the shape described above (don't hardcode exact folder names — read what's actually present, handle any subset being missing gracefully, e.g. someone might only have pdfs-english/ and cdrs/ with no transactions).
2. Determines which people have an associated CDR or transaction file (by matching the safe-name pattern used in filenames, e.g. `cdrs_mr_alex_vega.csv` → `mr alex vega` → find the matching FIR). People WITH network evidence get grouped into ONE Case (prompt for or accept a case name/FIR number as a script argument, don't hardcode "Case 003" as a magic value — make it a parameter). People WITHOUT any CDR/transaction file each become their OWN separate single-incident Case, exactly reflecting what the data actually represents (they're unrelated single incidents, and treating them as such is more accurate than forcing them into one artificial mega-case).
3. For the grouped network case: upload each relevant FIR PDF through the real evidence pipeline (not a shortcut — actually exercise uploadEvidence → the Inngest pipeline → structured extraction from Prompt #3 → entity resolution), then upload each relevant CDR/transaction CSV through the importers from Prompts #1/#2, then upload each relevant photo through the flow from Prompt #5 — in that order, since CDR/transaction linking to existing Persons depends on the FIR-derived Person/Phone/BankAccount data already existing.
4. For the 950-ish standalone cases, it's reasonable to batch-create them more lightly (they don't need the full network-linking order-dependency), but still route every file through the REAL parsing/extraction pipeline, not a shortcut that inserts pre-computed rows directly — the whole point of this script is to exercise the actual ingestion pipeline end-to-end as a realistic test, not to fake data into existence the way server/scripts/seed-graph.ts's synthetic generators do.
5. Log a clear summary at the end: cases created, people resolved vs. newly created, pending entity-resolution/face-match candidates awaiting review, any files that failed to import and why. This script is going to be genuinely useful as your primary way of sanity-checking the whole pipeline works, so make the output actually informative, not just a raw count.
6. Respect reasonable concurrency limits — 1000+ files hitting Inngest/R2/the NER and face-recognition microservices sequentially will be slow; process in controlled batches (a concurrency of somewhere in the 5-10 range is reasonable, matching the pattern the reference generator repo's own download-avatars.ts already uses for exactly this reason) rather than either fully sequential (too slow) or fully unbounded parallel (will overwhelm the microservices).

ACCEPTANCE CRITERIA:
- Running the script against a real clone of the reference dataset produces one Case with a genuinely connected graph (50+ people, real CALLED/TRANSFERRED_TO edges) and a large number of separate single-incident Cases for everyone else.
- The script uses the actual application ingestion pipeline (evidence upload, Inngest processing, entity resolution, importers) — not a direct-DB-insert shortcut.
- A partial failure on one file doesn't abort the whole run — failures are logged and the script continues.

When done and criteria are met, stage and commit:

git add -A && git commit -m "feat(scripts): add end-to-end folder-dataset import script for realistic pipeline testing

- New server/scripts/import-folder-dataset.ts: given a root folder matching the
  shape produced by the Synthetic_Data_Generator reference repo (FIR PDFs in
  one or more languages, per-person CDR/transaction CSVs, named photos), routes
  every file through the REAL evidence-upload/Inngest/extraction/entity-
  resolution pipeline built in the preceding commits — not a direct-DB shortcut.
- Automatically distinguishes the subset of people who have CDR/transaction
  evidence (grouped into one connected Case, name/number configurable via
  script argument) from people with only a standalone FIR (each becomes its
  own single-incident Case) — avoids diluting the one genuinely interconnected
  network into a mega-case dominated by unrelated single incidents.
- Processes files with bounded concurrency and continues past individual file
  failures, logging a clear end-of-run summary (cases created, entity-
  resolution candidates pending review, failures with reasons)."
```

---

### Prompt #7 — Entity-resolution-first, case-scoped query grounding for the NL-query agent

```
You're working on CrimeNet (Bun/TypeScript, server/src/nl-query/). This is the first commit of the guardrailed-agent feature series and does NOT yet add any write capability — it fixes how the EXISTING read-only pipeline resolves who/what a question is actually about, which the write-proposal work in later prompts depends on being correct.

CURRENT STATE: cypher-generator.service.ts's CYPHER_PROMPT instructs the LLM to "Use case-insensitive matching for names where possible (e.g., toLower(p.fullName) CONTAINS 'rahul')" — meaning a question like "who is John Doe connected to" gets turned into a literal substring match against however the LLM decided to spell/case the name, not a resolution through the entity-resolution pipeline that already knows about aliases, phonetic variants, and confirmed identity merges. This also means there's no guaranteed enforcement that a question scoped to one case ("within case 003") can't accidentally return results from other cases if the LLM's generated Cypher forgets the caseId filter — caseId is currently just implicitly present in the graph schema properties, not something enforced outside the LLM's own judgment.

TASK:
1. Before generating any Cypher, add an entity-grounding step: extract candidate person-name mentions from the question text (a lightweight NER pass is enough here — check if ner-service exposes a fast/cheap-enough mode, or do simple capitalized-phrase extraction as a first pass since this is about IDENTIFYING mentions, not full extraction), then for each candidate, call the existing entity-resolution matching logic (fuzzy-match.service.ts / phonetic-match.service.ts / the name-variant matcher from the previous audit series) against Persons already known in the target case, to resolve "John Doe" to a specific Person.id (or a small ranked set of candidate Person.ids if ambiguous — don't force a single silent guess when there's real ambiguity, see step 3).
2. Change the Cypher generation prompt/logic so that resolved Person.id values are passed as QUERY PARAMETERS (Neo4j's native parameterized-query mechanism, `$personId`), not interpolated as name strings for the LLM to fuzzy-match against inside Cypher. The LLM's job becomes "write a query using this person's already-resolved ID," which is both more accurate (uses the real entity-resolution pipeline instead of a crude CONTAINS) and safer (parameters, not string interpolation, further hardening the injection-resistance work from the previous audit).
3. If entity resolution returns more than one plausible candidate for a mentioned name with no clearly dominant confidence score, do not silently pick one — surface this back to the inspector as a clarifying response ("I found 2 people matching 'John Doe' in this case: ... which one did you mean?") rather than guessing, and definitely rather than falling back to a raw CONTAINS match, which is worse than either option.
4. Enforce case-scoping in CODE, not just in the prompt: executeNlQuery(caseId, question) already takes caseId as a parameter — make sure every Cypher execution path actually binds caseId as a required query parameter used in a WHERE/MATCH constraint that the code appends or validates is present, not something left entirely to the LLM to remember to include. If the LLM-generated Cypher doesn't reference the caseId parameter appropriately, that's now a validation failure in validateCypherString() (extend it) rather than a silent global-scope leak. Handle the explicit-cross-case-question scenario (an inspector explicitly asking to search beyond one case) as a SEPARATE, higher-permission code path gated by its own RBAC check — don't let a single caseId parameter quietly become optional to satisfy this case; check rbac.policy.ts for whether a cross-case search capability concept already exists, and if not, this is worth a small, clearly-flagged RBAC policy addition rather than silently allowing it through the normal endpoint.
5. Add tests: a question naming a person with an exact-match alias in the case resolves correctly; a question naming a person with a phonetic-variant spelling still resolves via the existing matcher; an ambiguous name with two plausible matches triggers a clarifying response instead of a guess; a Cypher query missing the caseId parameter binding is rejected by validateCypherString(); an explicit cross-case request is rejected without the higher permission and succeeds with it.

ACCEPTANCE CRITERIA:
- "Give me all links John Doe is connected to" resolves "John Doe" through the real entity-resolution pipeline (matching your own stated example), not a literal CONTAINS.
- "Give me all links to John Doe within case 003" is provably scoped to that case at the code level, not just by LLM instruction-following.
- Ambiguous name mentions produce a clarifying question, never a silent wrong guess.

When done and criteria are met, stage and commit:

git add -A && git commit -m "feat(nl-query): resolve person mentions via entity-resolution before Cypher generation, enforce case-scoping in code

- Added an entity-grounding step ahead of Cypher generation: candidate person
  mentions in the question are matched against the real entity-resolution
  pipeline (fuzzy/phonetic/alias, same logic used elsewhere in the app) scoped
  to the target case, instead of relying on the LLM to write a raw
  toLower(fullName) CONTAINS clause.
- Resolved Person.id values are passed as Cypher query parameters rather than
  interpolated name strings — both more accurate (uses real entity resolution)
  and further hardens injection-resistance alongside the existing read-only/
  schema-grounding validation.
- Ambiguous name mentions (multiple plausible candidates, no dominant
  confidence) now surface a clarifying question to the inspector instead of
  silently guessing.
- caseId is now a validated, code-enforced query parameter on every generated
  Cypher execution, not something left to prompt instructions alone; an
  explicit cross-case search request requires a separate, RBAC-gated path.
- Tests cover exact-match resolution, phonetic-variant resolution, ambiguous-
  name clarification, missing-caseId rejection, and cross-case RBAC gating."
```

---

### Prompt #8 — LangGraph write-proposal tool with `interrupt()`-gated human approval

```
You're working on CrimeNet. This follows Prompt #7 — the entity-resolution-first query grounding it built is what a write-proposal tool needs in order to know it's operating on the correct, already-verified Person/Evidence IDs rather than ambiguous text.

CONTEXT: server/src/nl-query/query-graph.service.ts already builds a LangGraph StateGraph (@langchain/langgraph@^1.4.15, already a dependency) for the existing read-only agentic pipeline (HyDE → Corrective RAG → self-correction), gated behind RAG_PIPELINE_MODE=agentic. This commit adds a NEW capability to that same graph: a tool the agent can invoke to PROPOSE a graph mutation (e.g., "link Person A to Evidence B" or "create an ASSOCIATED_WITH edge between these two people"), which must pause for explicit human approval before anything is executed — it must NEVER execute automatically, regardless of how confident the agent is.

TASK:
1. Define a narrow, explicit set of allowed write-proposal shapes as a discriminated union type (not an arbitrary "propose any Cypher" tool) — e.g.:
   - LinkPersonToEvidence { personId, evidenceFileId, relationshipType: 'MENTIONED_IN' | 'ASSOCIATED_WITH', reasoning }
   - LinkPersonToPerson { personAId, personBId, relationshipType: 'ASSOCIATED_WITH' | 'FAMILY', reasoning }
   - LinkPersonToAsset { personId, assetId, assetType: 'Phone' | 'BankAccount' | 'Vehicle', reasoning }
   Every shape requires the involved IDs to already exist (validate this — a proposal referencing a non-existent ID should be rejected before it's even shown to the inspector, not discovered as an error when they try to approve it) and a `reasoning` string the agent must fill in explaining WHY it's proposing this link (e.g. "both appear in CDR call records within a 2-minute window on the same evidence file"), so the inspector approving it has something concrete to evaluate rather than a bare assertion.

2. Add a new node to the LangGraph pipeline (alongside the existing HyDE/CorrectiveRAG/self-correction nodes) that the agent can route to when it determines a write would answer the inspector's request. Inside that node, call `interrupt({ proposalType, proposal, reasoning, affectedCaseId })` — this pauses the graph and returns the proposal payload to the caller. Requires a checkpointer: use `MemorySaver` for now (document clearly in a comment that this needs to become a durable, Postgres-backed checkpointer before any real multi-instance/production deployment, since MemorySaver loses all pending approvals on server restart — check what package provides Postgres-backed checkpointing for the JS LangGraph ecosystem specifically, verify it's actually available/current before committing to an exact package name, and if nothing suitable exists yet, say so explicitly in the comment rather than silently shipping the in-memory version as if it were production-ready).
3. Thread a `thread_id` per chat conversation (not per-message — the whole point of interrupt/resume is that the SAME conversation thread continues after a pause, so this needs to be a stable identifier tied to the chat session, not regenerated per request). Figure out where chat session identity should live given the current absence of any chat UI/session concept (this is genuinely new — there's no existing pattern to follow here since Prompt #10 builds the first chat UI) and pick something sensible (e.g., a server-generated UUID returned to the client on first message, sent back on every subsequent message in that conversation) — document the choice clearly since Prompt #10 depends on it.
4. Expose two new endpoints: POST /api/nl-query/chat (starts or continues a conversation, may return either a normal answer OR a pending-approval payload) and POST /api/nl-query/chat/:threadId/resume (submits an approve/reject/edit decision, resuming the graph via `Command({ resume: decision })`). Gate both behind requireAuth + a new or existing RBAC permission — check rbac.policy.ts for whether something like ('graph', 'propose') vs ('graph', 'write') distinction makes sense given the existing resource/action model, and add it cleanly rather than overloading an existing permission that means something narrower.
5. On REJECT, the graph resumes into a branch that acknowledges the rejection and does NOT execute anything — end the interaction cleanly, don't retry the same proposal automatically.
6. On APPROVE, the graph resumes into a branch that hands the (now-approved) proposal to the write executor — which does NOT exist yet, that's Prompt #9. For THIS commit, the approved-branch can call a placeholder function (clearly marked, e.g. `// TODO(next commit): wire to the real write executor from cypher-write-executor.service.ts`) that just logs the approval and returns a "not yet implemented" response — don't half-build the executor here, keep this commit scoped to the interrupt/approval plumbing itself.
7. Add tests: a proposal referencing a non-existent Person ID is rejected before reaching the interrupt(); a normal question that doesn't require a write never triggers the write-proposal node at all (the existing read pipeline still works unchanged); resuming with a reject decision does not call the placeholder executor; resuming with an approve decision does call it.

ACCEPTANCE CRITERIA:
- The agent can propose one of the defined narrow write shapes, but the proposal is unreachable/inert until an explicit approve resume happens — verify this by tracing the code path, not just by testing the happy path.
- A rejected proposal cleanly ends without executing anything.
- The existing read-only agentic pipeline is completely unaffected for questions that don't need a write.

When done and criteria are met, stage and commit:

git add -A && git commit -m "feat(nl-query): add human-in-the-loop write-proposal tool via LangGraph interrupt()

- New node in the existing agentic LangGraph pipeline (query-graph.service.ts)
  that the agent routes to when a request implies a graph mutation. The node
  calls interrupt() with a narrow, typed proposal (LinkPersonToEvidence /
  LinkPersonToPerson / LinkPersonToAsset — a discriminated union, NOT an
  arbitrary-Cypher-proposal tool), including a required reasoning string, and
  the graph does not proceed past this point without an explicit resume.
- Every proposed ID is validated to reference an existing entity before the
  proposal is even surfaced, so an inspector never has to discover an invalid
  reference by trying to approve it.
- New endpoints: POST /api/nl-query/chat (start/continue a conversation, may
  return a pending-approval payload) and POST /api/nl-query/chat/:threadId/
  resume (approve/reject/edit, resumes via Command({resume})). Gated by a new
  RBAC permission distinct from plain graph-read.
- Uses MemorySaver as the LangGraph checkpointer for now — explicitly flagged
  in comments as needing a durable Postgres-backed checkpointer before any
  real deployment, since MemorySaver loses pending approvals on restart.
- Approve path calls a placeholder executor (real implementation is the next
  commit) so this commit stays scoped to the interrupt/approval plumbing.
- Reject path cleanly terminates without executing anything. Tests confirm
  the approval gate cannot be bypassed and the existing read-only pipeline is
  unaffected for non-write questions."
```

---

### Prompt #9 — The narrow write executor + audit trail

```
You're working on CrimeNet. This follows Prompt #8 directly — it replaces that commit's placeholder executor with the real one.

CONTEXT (read this carefully — it's the security core of the whole feature): the write executor's ENTIRE job is to take one of the narrow, already-approved proposal shapes from Prompt #8 (LinkPersonToEvidence / LinkPersonToPerson / LinkPersonToAsset) and turn it into exactly one safe graph mutation. It must NEVER accept a raw Cypher string from the LLM — that would silently reopen the exact vulnerability class the read-path hardening closed for reads (an earlier audit found CVE-2026-55615 as real precedent for unvalidated LLM-generated Cypher reaching session.run()). The narrowness of the proposal shape IS the security boundary here, not a string-pattern filter on generated Cypher text.

TASK:
1. Create server/src/nl-query/graph-write-executor.service.ts with one function per approved proposal shape (NOT one generic "execute this Cypher" function) — e.g. executeLinkPersonToEvidence(proposal, approvedByUserId, caseId), executeLinkPersonToPerson(...), executeLinkPersonToAsset(...). Each function's Cypher is a FIXED, hand-written template with only the specific IDs as parameters — e.g.:
   MATCH (p:Person {id: $personId}), (e:EvidenceFile {id: $evidenceFileId})
   WHERE p.caseId = $caseId AND e.caseId = $caseId
   MERGE (p)-[r:MENTIONED_IN]->(e)
   SET r.createdAt = datetime(), r.approvedBy = $approvedByUserId, r.proposalReasoning = $reasoning
   RETURN r
   Note: MERGE (not CREATE, per the research on idempotent writes — an inspector re-approving after a network hiccup shouldn't create a duplicate edge), the WHERE clause re-validates both entities belong to the claimed case (defense in depth — even though Prompt #7/#8 should have already ensured this, re-check it at the point of actual mutation rather than trusting it was checked once upstream), and the edge itself records who approved it and why, directly on the relationship, not just in a separate audit table.
2. Use a Neo4j session/transaction WITHOUT `executeRead()` for these (they're legitimate writes) but keep the OTHER defenses from the read path where they still apply: a timeout, and validating that personId/evidenceFileId/etc. actually resolve to existing nodes of the expected label immediately before the MERGE (a final existence check right at execution time, not just relying on Prompt #8's earlier validation — state can change between proposal and approval if some time passes).
3. Write a full audit-log entry (check whatever audit-logging mechanism already exists — AuditLog model referenced elsewhere in the schema/services, likely tied into the existing AuditAction enum used by anomaly-insider-threat.service.ts) recording: the proposal as it was shown to the inspector, who approved it, when, the reasoning the agent gave, and the resulting relationship ID — enough that a full "why does this edge exist" trace is possible later without guessing.
4. Wire this into Prompt #8's approve-resume branch, replacing the placeholder.
5. Add tests: each proposal shape produces exactly the expected MERGE (not CREATE), re-running the same approved proposal twice does not create a duplicate edge, a proposal where one of the entities no longer exists at execution time (simulate: deleted between proposal and approval) fails cleanly with a clear error rather than a partial write, and the resulting edge/audit entry correctly records the approving user and reasoning.

ACCEPTANCE CRITERIA:
- No code path in this executor accepts a raw Cypher string generated by an LLM — every mutation is one of the fixed, hand-written, parameterized templates.
- Re-approving/re-executing the same proposal is idempotent (MERGE), never creates duplicates.
- Every executed write has a complete, queryable audit trail: proposal, approver, timestamp, reasoning.

When done and criteria are met, stage and commit:

git add -A && git commit -m "feat(nl-query): implement narrow write executor for approved graph-write proposals

- graph-write-executor.service.ts: one function per approved proposal shape
  (LinkPersonToEvidence/LinkPersonToPerson/LinkPersonToAsset), each a FIXED,
  hand-written, parameterized Cypher template — never a raw LLM-generated
  Cypher string. This is the actual security boundary for the write feature;
  the narrow proposal shape from the previous commit is what makes this safe,
  not a string-pattern filter on generated text.
- Every template uses MERGE (idempotent — re-approving after a retry never
  duplicates an edge), re-validates both entities belong to the claimed case
  at execution time (defense in depth beyond the proposal-time check), and
  re-confirms both entities still exist immediately before the mutation.
- The created relationship records who approved it, when, and the agent's
  stated reasoning directly on the edge, plus a full AuditLog entry.
- Wired into the approve-resume branch from the previous commit, replacing
  the placeholder. Tests confirm idempotency, case re-validation, clean
  failure when an entity no longer exists at execution time, and complete
  audit-trail correctness."
```

---

### Prompt #10 — Frontend agent chat window with approve/reject UI

```
You're working on CrimeNet's client (Next.js, shadcn/ui components already in use per client/.claude/skills/shadcn/). There is currently NO chat/NL-query UI in the client at all — this is new UI, not an extension of an existing screen. This follows Prompts #7-#9 (backend chat/resume endpoints must exist first).

TASK:
1. Create a new client/features/agent-chat/ feature directory (matching the existing feature-folder convention already used for auth/cases/evidence/map — check one of those, e.g. client/features/evidence/, for the components/hooks subfolder pattern and mirror it) with:
   - A chat panel component: message list (user questions + agent answers), a text input, and — critically — a distinct visual treatment for a PENDING APPROVAL message that is NOT styled like a normal answer (make it unmistakably different: e.g. a bordered card with the proposed change described in plain language, the agent's stated reasoning, and explicit Approve / Reject buttons — never auto-render it as if it were just another chat bubble the inspector might skim past).
   - A hook (e.g. useAgentChat) wrapping POST /api/nl-query/chat and POST /api/nl-query/chat/:threadId/resume, managing the thread_id (generate and persist one per chat session — sessionStorage or component state is fine, this doesn't need to survive a full page reload necessarily, but does need to survive the approve/reject round-trip within one sitting) and the pending-approval state.
   - Where a normal answer includes Cypher/graph results (mirroring the existing NL-query response shape), render them clearly; where a response is a pending-approval payload, render the approval card instead and block sending a new free-text message until the pending one is resolved (approved or rejected) — don't let the inspector fire off a second question while a write is awaiting their decision, since that could get confusing about which answer belongs to which proposal.
2. Add this chat panel somewhere reachable from the case view (check client/app/(protected)/cases/[caseId]/ for how other case-scoped panels are surfaced — a tab or a slide-over panel consistent with the existing case page layout, not a whole new top-level route, since the chat is meant to be case-scoped per your own stated requirement).
3. Respect the existing RBAC-driven UI visibility pattern (client/lib/permissions.ts / client/components/rbac/ — check the existing pattern other write-gated UI already uses) so the chat panel (or at least its write-proposal capability) only renders for a role with the new write-proposal permission from Prompt #8, and gracefully degrades to read-only chat (or hides entirely) for roles without it — check what's sensible given the existing INSPECTOR/ADMIN/AUDIT_LOGGER role set.
4. Add a lightweight component test or storybook-style fixture (whatever testing pattern already exists for client components, if any — if none exists yet, a minimal render test is enough, don't build out a whole client test framework as a side effect of this commit) verifying: a pending-approval response renders the approval card and blocks new input until resolved; approving calls the resume endpoint with the correct thread_id and decision.

ACCEPTANCE CRITERIA:
- A pending write proposal is visually unmistakable — it cannot be confused with, or accidentally skimmed past as, a normal answer.
- The inspector cannot send a new question while a proposal is awaiting their decision.
- The panel is reachable from the case view and scoped to that case's chat thread.

When done and criteria are met, stage and commit:

git add -A && git commit -m "feat(client): add case-scoped agent chat panel with distinct write-approval UI

- New client/features/agent-chat/ feature: chat panel (message list + input)
  wired to the new POST /api/nl-query/chat and .../chat/:threadId/resume
  endpoints, managing a per-session thread_id across the approve/reject
  round-trip.
- Pending-approval responses render as a visually distinct card (proposed
  change in plain language + the agent's stated reasoning + explicit
  Approve/Reject buttons) — never styled like a normal chat answer, and new
  free-text input is blocked while a proposal is awaiting a decision, so it's
  never ambiguous which answer belongs to which pending write.
- Surfaced as a case-scoped panel on the existing case view (not a new
  top-level route), gated by the new write-proposal RBAC permission —
  degrades to read-only chat (or hides) for roles without it.
- Tests cover the approval-card render path and the resume-call payload shape."
```

---

### Prompt #11 — Multimodal input in the agent chat (image + CDR/transaction paste-or-upload)

```
You're working on CrimeNet (client + server). This follows Prompt #10 (chat UI must exist) and Prompts #1/#2/#5 (the importers and face-matching this routes to must exist).

TASK:
1. Client: extend the chat input from Prompt #10's agent-chat feature to accept a file drop/attach (image or .csv), not just free text. On attach, classify client-side by MIME/extension (don't guess from content) and show a clear "attached: <filename> (image / CDR-style CSV / transaction-style CSV)" indicator before sending — the inspector should see what the system thinks they attached before it does anything with it.
2. Server: extend POST /api/nl-query/chat to accept an optional file alongside the text message (multipart, matching the existing multer pattern from evidence.controller.ts) and route based on classified type:
   - Image → face-recognition-service's existing /detect-and-embed → match against the CURRENT CASE's known Persons only (respect case-scoping exactly as Prompt #7 established for text queries — an image match should never leak across cases either) → if there's a plausible candidate, this becomes a write-proposal (LinkPersonToEvidence or a new-if-needed proposal shape like "this photo matches an existing Person") through the SAME interrupt()-gated approval flow from Prompts #8/#9 — do not add a second, parallel approval mechanism, reuse the one that exists.
   - CDR/transaction-shaped CSV → run Prompt #1/#2's importer in a PREVIEW mode (you may need to add a `previewOnly: boolean` parameter to importCdrFile/importTransactionFile that runs the parse + entity-resolution-matching steps but returns the summary object WITHOUT calling the final create/sync steps) → present the summary (rows found, people it would resolve to, new pending candidates it would create) as a proposal requiring approval before actually calling the real (non-preview) import.
3. Add case-scoping and permission checks identical in spirit to the text-query path — a multimodal query is not a separate, less-guarded path just because the input type is different.
4. Add tests: an attached image routes to face-matching and produces a gated proposal, never an auto-link; an attached CDR CSV produces an accurate preview summary before any DB write; an attachment for a case the requesting user doesn't have access to is rejected before any processing happens (check this against the existing station-scope/RBAC middleware pattern).

ACCEPTANCE CRITERIA:
- Attaching an image to a chat message never creates a person-evidence link without going through the same approval gate as a text-driven proposal.
- Attaching a CDR/transaction CSV shows an accurate before-you-commit preview, and the actual import only happens after approval.
- Every multimodal path respects the same case-scoping and RBAC checks as the text-query path — no separate, weaker path for non-text input.

When done and criteria are met, stage and commit:

git add -A && git commit -m "feat(nl-query): support image and CSV attachments in agent chat, routed through the existing approval gate

- Chat input now accepts an image or CDR/transaction-shaped CSV attachment
  alongside free text. Client-side classification (by MIME/extension) shows
  the inspector what the system thinks was attached before anything happens.
- Image attachments route to face-recognition-service's existing embedding/
  match flow, scoped to the current case's Persons only, and any resulting
  candidate becomes a write-proposal through the SAME interrupt()-gated
  approval flow used for text-driven proposals — no parallel/weaker path.
- CSV attachments run the existing CDR/transaction importers in a new
  preview-only mode (parses + resolves candidates, does not write) and the
  summary is shown as an approval-gated proposal before the real import runs.
- All multimodal paths enforce the same case-scoping and RBAC checks as the
  text-query path. Tests cover: gated image-match proposals, accurate CSV
  preview-before-commit, and case-access rejection before any processing."
```

---

### Prompt #12 — Tests for the write-guardrail invariant end-to-end

```
You're working on CrimeNet. This follows Prompts #7-#11. Individual unit tests already exist per-commit above — this commit adds END-TO-END guardrail-invariant tests that specifically try to break the "never write without approval" property across the whole feature, not just unit-test each piece in isolation.

TASK: add an integration-style test suite (server/src/nl-query/__tests__/write-guardrail.integration.test.ts or wherever fits the existing test-organization convention) that specifically attempts:
1. Calling the resume endpoint with a thread_id that was never actually interrupted (a forged/guessed thread_id) — must fail cleanly, must not execute anything.
2. Calling resume twice with 'approve' for the same thread_id (double-approval / replay) — the second call must not create a duplicate edge (exercises the MERGE-idempotency from Prompt #9 at the integration level, not just the unit level).
3. A proposal for entities in Case A, approved by a user who only has permission on Case B — must be rejected at the RBAC/station-scope layer, not just silently succeed because the IDs happened to be valid.
4. Attempting to directly call the write-executor functions from Prompt #9 without going through an approved, interrupted LangGraph thread at all (i.e., can anything in the codebase call graph-write-executor.service.ts's functions from somewhere OTHER than the approve-resume branch?) — grep the codebase for all call sites of these functions as part of writing this test's rationale, and if you find any other call site, that's a real bug to flag/fix as part of this commit, not just something to note.
5. A proposal whose reasoning field is empty/missing — should be rejected at proposal-creation time (Prompt #8's validation), confirmed here at the integration level too.

ACCEPTANCE CRITERIA:
- All five scenarios above are covered and passing.
- If step 4's codebase grep finds any write-executor call site outside the approved-resume branch, it's fixed in this same commit, not just flagged.

When done and criteria are met, stage and commit:

git add -A && git commit -m "test(nl-query): add end-to-end tests specifically targeting the write-approval invariant

- New integration test suite attempting to break 'no graph write without
  explicit human approval' across the whole feature: forged thread_id resume,
  double-approval/replay (confirms MERGE idempotency holds at the integration
  level), cross-case approval without permission, and direct calls to the
  write-executor bypassing the approved-resume branch entirely.
- Audited all call sites of graph-write-executor.service.ts's functions as
  part of writing these tests; [fixed / confirmed none exist] outside the
  approve-resume branch — [describe what was found/fixed if anything was].
- Confirms empty/missing proposal reasoning is rejected at both proposal-
  creation time and re-verified at this integration level."
```

---

### Prompt #13 — Documentation: architecture update + "using the synthetic test dataset" guide

```
You're working on CrimeNet. This is the last commit in this series — do it after all the above have landed, since its job is to accurately document what they built.

TASK:
1. Extend the existing agentic-RAG architecture doc (the one added by the "docs: document agentic RAG pipeline architecture" commit — find and read it first) with a new section covering the write-proposal feature: the narrow proposal-shape design, why interrupt()/Command(resume) was chosen over a custom approval queue, why the write executor uses fixed hand-written Cypher templates instead of validated free-form Cypher (contrast explicitly with the read path's approach, and explain WHY they're different — a reader shouldn't have to guess why reads get schema-grounding-validated free-form Cypher but writes get fixed templates), and the current MemorySaver-checkpointer limitation (pending approvals do not survive a server restart) flagged clearly as a known production gap, not glossed over.
2. Add a new docs/synthetic-test-data.md explaining: what github.com/MEHULARORA11/Synthetic_Data_Generator produces and how CrimeNet's importers (built in this prompt series) consume it, how to run the end-to-end import script from Prompt #6 against a real clone of that repo, and — importantly — an explicit note that only the first ~50 people in that dataset form a connected network and the rest are standalone single-incident test cases, so anyone using this data for a demo knows to look at the right case.
3. Re-verify (don't just re-word) docs/gap-analysis-v5.md against the actual current state of every module touched in this series — CSV ingestion, multilingual NER, the write-proposal feature — and update it accurately, following the same "point-in-time correction" disclaimer style the file already uses.
4. Update the root README's "running locally" section if the env var list changed as a result of this series (check — IndicNER's model download, a checkpointer choice, etc. may have introduced new required configuration; cross-reference against the actual current .env.example files in server/ and client/ rather than assuming, since those are the source of truth).

ACCEPTANCE CRITERIA:
- Someone who has never seen this conversation can read the updated architecture doc and understand exactly why reads and writes are validated so differently, without needing to ask.
- The synthetic-test-data doc lets someone actually reproduce a working demo case from a fresh clone of both repos, unassisted.
- gap-analysis-v5.md accurately reflects reality, not aspiration.

When done and criteria are met, stage and commit:

git add -A && git commit -m "docs: document write-proposal architecture, add synthetic-test-data usage guide, sync gap-analysis

- Extended the agentic-RAG architecture doc with the human-in-the-loop
  write-proposal design: why interrupt()/Command(resume) was chosen, why the
  write executor uses fixed Cypher templates (contrasted explicitly against
  the read path's validated free-form approach), and the current MemorySaver
  checkpointer limitation flagged as a known gap, not glossed over.
- New docs/synthetic-test-data.md: how the Synthetic_Data_Generator reference
  repo's output maps to CrimeNet's importers, how to run the end-to-end
  import script, and an explicit note that only ~50 of the 1000 generated
  people form a connected network — the rest are standalone test cases.
- gap-analysis-v5.md re-verified (not just re-worded) against actual current
  state of every module touched across this series.
- Root README's env var / running-locally section cross-checked against the
  actual current .env.example files and updated if anything changed."
```

---

## 6. Full environment variable reference — every folder

Based on `server/src/env.ts` (the actual validated schema — the source of truth) plus what's referenced directly via `os.environ`/`process.env` in the two Python microservices and the ledger service, plus the client's `.env.example`. A couple of things noted below are inconsistent in the repo today — flagged where relevant rather than silently smoothed over.

### `server/.env`

```
# Database
DATABASE_URL=                          # Postgres connection string, e.g. postgresql://postgres:password@localhost:5432/crimenet

# Better Auth
BETTER_AUTH_SECRET=                    # min 16 chars — generate: openssl rand -base64 32
BETTER_AUTH_URL=                       # Base URL of the Next.js client, e.g. http://localhost:3000

# Google OAuth
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
ALLOWED_GOOGLE_WORKSPACE_DOMAIN=       # Restricts sign-in to this Workspace domain (the OAuth "hd" param) — e.g. "police.gov.in" in production, any string in dev

# Pinecone
PINECONE_API_KEY=
PINECONE_INDEX_NAME=                   # e.g. crimenet-index — narrative/text embeddings
PINECONE_FACE_INDEX_NAME=              # defaults to crimenet-face-index if unset — face embeddings

# Face Recognition Service
FACE_RECOGNITION_SERVICE_URL=http://localhost:8001

# NER Service
NER_SERVICE_URL=http://localhost:8000

# Internal service-to-service auth (shared with ner-service and face-recognition-service — see below)
INTERNAL_SERVICE_KEY=                  # required — must be a real generated secret, not the docker-compose dev default, in any non-local environment

# OpenAI
OPENAI_API_KEY=

# Cloudflare R2 (evidence file storage)
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_NAME=
R2_PUBLIC_URL=                         # optional — only if the bucket has a public custom domain

# Server
PORT=4000
CLIENT_URL=http://localhost:3000       # the Next.js client origin
GATEWAY_SECRET_TOKEN=                  # required — real generated secret; do NOT reuse the docker-compose dev value ("dev-gateway-token-123") anywhere but local dev

# Inngest (dev only)
INNGEST_DEV=1                          # remove/unset in production
INNGEST_EVENT_KEY=                     # required in production; docker-compose uses "local" for the dev Inngest server
INNGEST_SIGNING_KEY=                   # required in production; docker-compose uses "local" for the dev Inngest server

# Neo4j
NEO4J_URI=bolt://localhost:7687
NEO4J_USER=neo4j
NEO4J_PASSWORD=password

# LLM harness (nl-query pipeline)
LLM_MAX_RETRIES=2
LLM_TIMEOUT_MS=20000
RAG_PIPELINE_MODE=legacy               # "legacy" = single-shot chain, "agentic" = HyDE+CRAG+LangGraph+mem0 pipeline

# mem0 (conversational memory for nl-query)
MEM0_API_KEY=                          # from https://app.mem0.ai — Platform API key
MEM0_HOST=                             # optional — only if self-hosting mem0's OSS server

# Node
NODE_ENV=development
```

### `client/.env`

```
NEXT_PUBLIC_APP_URL=                   # used by auth-server.ts for the get-session request base URL
NEXT_PUBLIC_API_BASE_URL=              # base URL prefix used by client API hooks
NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=       # Google Maps APIProvider key, used in map-view.tsx
BACKEND_URL=                           # used server-side in next.config.ts rewrites
```

**Note a real inconsistency here:** `docker-compose.yml`'s `client` service only sets `NEXT_PUBLIC_API_URL` (singular "API_URL", not `API_BASE_URL`), which doesn't match any of the four variables `client/.env.example` actually documents. Worth resolving which one the code actually reads (grep the client for every `process.env.NEXT_PUBLIC_*` and `process.env.BACKEND_URL` reference) before assuming either file is currently correct — this is exactly the kind of drift the docs-sync work in Prompt #13 above should catch, but it's worth knowing about now rather than being surprised when `client/.env` doesn't work as documented.

### `ner-service/.env`

```
INTERNAL_SERVICE_KEY=                  # must match server's INTERNAL_SERVICE_KEY exactly — shared secret for internal service-to-service auth
```

(After Prompt #4 in the series above lands, no new required env var — IndicNER loads by model name from HuggingFace at startup, not via an env-configured path, unless you choose to pin a local model cache directory, which is optional.)

### `face-recognition-service/.env`

```
INTERNAL_SERVICE_KEY=                  # must match server's INTERNAL_SERVICE_KEY exactly
```

### `ledger-service/.env`

```
DATABASE_URL=                          # same Postgres connection string as server/.env's DATABASE_URL
```

### Docker Compose dev-only defaults (do not reuse these values anywhere but local `docker compose up`)

These are hardcoded directly in `docker-compose.yml` for local convenience and are NOT meant to be copied into any real `.env` file:
```
POSTGRES_PASSWORD=password
NEO4J_PASSWORD=password
GATEWAY_SECRET_TOKEN=dev-gateway-token-123
INTERNAL_SERVICE_KEY=dev-internal-service-key-123
INNGEST_EVENT_KEY=local
INNGEST_SIGNING_KEY=local
```

### New env vars this prompt series may introduce (verify exact names once the relevant commits actually land, per Prompt #13's job of syncing docs)

- A durable LangGraph checkpointer connection string, if/when Prompt #8's `MemorySaver` gets upgraded to a Postgres-backed one (likely reusable as the same `DATABASE_URL` already defined, but confirm — some checkpointer packages want their own connection string format or a separate schema).
- A language-detection library may need no env var at all (most run fully offline/local), but double-check whichever specific library Prompt #4 ends up choosing.

////////////////////////////////////////////////////////////////////////////////

# CrimeNet — Deep Audit, Research Findings & Antigravity Commit Plan

Repo analyzed: `github.com/MEHULARORA11/CrimeNet` at its current `main` (Bun/Express/Prisma/Neo4j/Pinecone/LangChain.js server, three Python microservices, Next.js client). This picks up from the earlier agentic-RAG work already merged (HyDE, Corrective RAG, LangGraph, mem0 — commits `a67cdce`..`5538c96`) and goes much deeper: a line-by-line audit of the pipeline that work produced, plus fresh research into advanced RAG, face-recognition accuracy, and document/image quality — because a lot has been built since that first pass, and it's worth checking it actually works before building further on top of it.

**Headline finding, stated up front: the NL-query feature — the centerpiece of all that RAG work — is currently 100% non-functional over HTTP.** Both `/api/nl-query` and `/api/nl-query/chat` throw a `ReferenceError` on every single request, before any RAG logic even runs. This isn't a nitpick to fix eventually — it's why Part A below comes before anything else in this document, including the "advanced RAG" upgrades you asked for. There's no point adding a reranker to a pipeline whose HTTP endpoint currently can't be reached at all.

I did not read all ~850 files line-by-line — a lot of that count is vendored shadcn/ui components, `.agents/skills` tooling scripts, and lockfiles, which aren't "your code." What I did do: a genuine line-by-line pass on the entire nl-query/RAG pipeline (every file in `server/src/nl-query/`), the three Python microservices in full, the evidence-ingestion pipeline (`inngest/`, `parsers/`, `services/process-source.service.ts`), the face-matching path, and the ledger service — the highest-risk, most-recently-changed modules. Everything in Part A is something I traced myself and can point at an exact line for. Part B/C/D recommendations are grounded in dated 2026 sources (linked inline) plus what I confirmed is/isn't already in the repo.

---

## Part A — Critical bugs (fix these first, in this order)

### A1. `nl-query.controller.ts`: `handleNlQuery` and `handleChatQuery` reference `user`/`sessionUser` that don't exist

```
server/src/controllers/nl-query.controller.ts:21   const userId = user.id;
server/src/controllers/nl-query.controller.ts:22   const role = sessionUser?.['role'] as string;
server/src/controllers/nl-query.controller.ts:65   const userId = user.id;
server/src/controllers/nl-query.controller.ts:66   const role = sessionUser?.['role'] as string;
```
Neither `handleNlQuery` nor `handleChatQuery` ever declares `sessionUser` or `user` — there's no `const sessionUser = req.session?.user...` line in either function. `handleResumeQuery`, right below them in the same file, does it correctly (line 180-185) — this is exactly the established pattern everywhere else in the codebase (`case.controller.ts`, `entity-resolution.controller.ts`, `face-recognition.controller.ts` all do the same `req.session?.user` extraction). This means **every call to `POST /api/nl-query` and `POST /api/nl-query/chat` throws `ReferenceError: user is not defined` immediately**, regardless of `RAG_PIPELINE_MODE`, regardless of whether the question is a read or a write. Nothing downstream of this line — HyDE, CRAG, the LangGraph loop, memory, none of it — is currently reachable through the API.

### A2. `query-graph.service.ts`: `submitChatQuery` references `finalState`, which was never declared

```
server/src/nl-query/query-graph.service.ts:363   const currentState = snapshot.values as QueryGraphState;
server/src/nl-query/query-graph.service.ts:365   if (finalState.cypherError) {          // <-- finalState undefined
server/src/nl-query/query-graph.service.ts:370-380  ...finalState.results, finalState.cypher, etc.
```
Only `currentState` is declared in `submitChatQuery`. `finalState` is a different function's local variable (`resumeChatQuery`, further down, correctly declares its own `const finalState = ...`). Even with A1 fixed, every plain "read" question (anything that doesn't trigger a write-proposal interrupt) throws `ReferenceError: finalState is not defined` inside `submitChatQuery`. This is very likely why `query-graph.service.test.ts`'s very first test — `'processes a read question normally without triggering write-proposal node'` — is failing right now if you run `bun test`.

**Why this shipped silently:** `.github/workflows/ci.yml` has a step literally commented `# Build server (typecheck via build)`. `bun build` does not type-check — it transpiles by stripping types, the same way esbuild does. TypeScript itself would flag `finalState` as `TS2304: Cannot find name` in about one second, but nothing in CI or `bun test` actually invokes `tsc`. This is worth fixing at the root, not just patching the symptom (see A7).

**Fix:** rename `currentState` → `finalState` throughout `submitChatQuery` (or vice versa — pick one, `resumeChatQuery` already uses `finalState` so match that).

### A3. The new agentic pipeline silently dropped case-scoping and entity resolution

This is the most important finding in this document. The legacy path (`cypher-generator.service.ts`'s `executeNlQuery`) is careful: it calls `resolveMentionsInCase` (fuzzy + phonetic + Indian-name-variant matching, scoped to `personsInCase` for the given `caseId`), builds a `caseScopeRule` that's injected into the prompt mandating `$caseId` in every MATCH clause, passes `params = { caseId, ...resolvedMentions }` into `executeNeo4jCypher`, and `validateCypherString` rejects any query that doesn't literally contain `$caseId` (unless `crossCaseAllowed`).

The new LangGraph path (`query-graph.service.ts`'s `generateCypher`/`executeCypher` nodes) does **none of this**:
- `AGENTIC_CYPHER_PROMPT` has no case-scoping rule at all — compare its 5 rules to `CYPHER_PROMPT`'s, which has an explicit `{caseScopeRule}` slot.
- `executeCypher` calls `executeNeo4jCypher(state.cypher)` with **no second argument** — `params` defaults to `{}`, so even if the LLM happened to emit `$caseId` in the query text, it would never be bound to an actual value.
- `resolveMentionsInCase` is never called anywhere in `query-graph.service.ts` — the entity-resolution work (fuzzy/phonetic/Indian-name-variant matching, git commit `2c454a2`) only protects the legacy path.

Right now A1+A2 crash before this becomes reachable, which is accidentally masking it. The moment someone fixes A1/A2 without also fixing this, the agentic path becomes reachable and will do one of two things: reject almost every query via `validateCypherString`'s "missing $caseId" check (since nothing tells the LLM to include it), or — worse — pass that check on a fluke (e.g. if a previous error message containing the literal text `$caseId` gets echoed back into a retry prompt) while `params` is still empty, causing a Neo4j `ParameterMissing` error, or in the worst case, a query that happens to run without ever actually being scoped to the requesting investigator's case. This is the exact load-bearing RBAC wall that `docs/vector-search-pinecone.md` describes for Pinecone — it needs to hold in the graph-query path too, and right now it doesn't in the newer of the two implementations.

**Fix:** in `generateCypher`, add the same case-scoping rule text used in `CYPHER_PROMPT` to `AGENTIC_CYPHER_PROMPT`; call `resolveMentionsInCase(state.question, state.caseId)` in a new node (or inside `generateCypher`) the same way the legacy path does, and pass the resulting `params` (including `caseId`) into `executeNeo4jCypher(state.cypher, params)` in `executeCypher`. Reuse the existing functions — don't reimplement them.

### A4. `graph-write-executor.service.ts` — three separate bugs in the write-approval path

1. **Missing imports.** `executeImportCsv` calls `downloadFromR2`, `importCdrFile`, and `importTransactionFile` — none of the three are imported anywhere in this file (only `neo4jDriver`, `prisma`, `logAuditAction`, and the `WriteProposal` type are). They exist correctly elsewhere (`../lib/r2.js`, `../services/cdr-import.service.js`, `../services/transaction-import.service.js`) — just not imported here. Approving any `ImportCsv` write-proposal throws `ReferenceError`. No test exercises this path (`graph-write-executor.service.test.ts` only covers `LinkPersonToEvidence`/`LinkPersonToPerson`/`LinkPersonToAsset`), which is why it wasn't caught.
2. **Invalid audit-log enum value.** All four `executeLink*`/`executeImportCsv` functions call `logAuditAction({ action: 'GRAPH_WRITE' as any, ... })`. Check the Prisma schema: `enum AuditAction { READ WRITE FACE_MATCH_QUERY FACE_MATCH_CONFIRM FACE_MATCH_REJECT CASE_EXPORT GRAPH_QUERY NL_QUERY LOGIN WARRANT_ESCALATION }` — there is no `GRAPH_WRITE` value. The `as any` is silencing a real TypeScript error (`TS2322`), not a false positive. Every approved write proposal will execute successfully against Neo4j and then throw a Postgres invalid-enum-value error at the audit-logging step immediately after — meaning the mutation happens but the request appears to fail, and (depending on what's upstream) the investigator may see an error for a write that actually went through.
3. **Unconstrained `relationshipType`/`assetType` → Cypher injection.** In `query-graph.service.ts`, `WriteProposalSchema` types `relationshipType` and `assetType` as plain `z.string()` for all four proposal variants (even though the exported TypeScript type `WriteProposal` claims `relationshipType: 'MENTIONED_IN' | 'ASSOCIATED_WITH'` for one variant — the compile-time type and the runtime Zod validator disagree, and the Zod schema is what actually gates the LLM's structured output). In `graph-write-executor.service.ts`, these values are string-interpolated directly into Cypher relationship-type/label positions — e.g. `` MERGE (p)-[r:\`${proposal.relationshipType}\`]->(e)`` and `` MATCH (p:Person {...}), (a:\`${proposal.assetType}\` {...}) `` — because Neo4j has no way to parameterize a relationship type or node label (this is a real Cypher limitation, not a workaround choice). With no allow-list, a proposal whose `relationshipType` contains a backtick can break out of the identifier and inject arbitrary Cypher. The realistic attack surface isn't a directly malicious user — it's the LLM being influenced by adversarial text embedded in ingested "evidence" (indirect prompt injection: a crafted case document gets retrieved as RAG context, shapes what the LLM proposes as a write).

**Fixes:**
- Add the three missing imports to `graph-write-executor.service.ts`.
- Add `GRAPH_WRITE` to the Prisma `AuditAction` enum and run a migration (simplest, most honest option — don't silently reuse `WRITE`, since `GRAPH_WRITE` vs `WRITE` is a meaningful distinction for anyone reading the audit log later).
- Change `relationshipType` in `WriteProposalSchema` to `z.enum([...])` matching the actual edge types already declared in `GRAPH_SCHEMA` (`CALLED`, `TRANSFERRED_TO`, `CO_OCCURRED_WITH`, `ASSOCIATED_WITH`, `OWNS`) — narrowed further per proposal type where the TS type already implies a narrower set (e.g. `LinkPersonToEvidence` → `z.enum(['MENTIONED_IN', 'ASSOCIATED_WITH'])`, matching the existing TS type). Same for `assetType` — constrain to the actual asset node labels (`Phone`, `BankAccount`, `Vehicle`). Add a regex allow-list (`/^[A-Z_]+$/`) as defense-in-depth even after the enum, since Cypher's own limitation is exactly why this needs to be validated before ever reaching string interpolation.

### A5. `ledger-service` has no authentication and unrestricted CORS

Compare `docker-compose.yml`'s service definitions: `ner-service` and `face-recognition-service` both get `INTERNAL_SERVICE_KEY=dev-internal-service-key-123`, and their `main.py` files both enforce it via `verify_internal_key`. `ledger-service` gets **no such environment variable**, and `ledger-service/index.ts` has no authentication check on any of its five endpoints at all — `/anchor-hash`, `/verify-hash`, `/grant-access`, `/verify-warrant`, `/tx-history`. It also calls `app.use(cors())` with no origin restriction. Given commit `d20a64f`'s message is literally *"implement internal service key validation across services"*, this looks like an incomplete rollout rather than a deliberate choice — `ledger-service` is arguably the single most sensitive service in the system (it's the evidence-integrity and warrant-access-grant ledger), and right now anyone who can reach port 3002 can call `POST /grant-access` to grant themselves warrant access to any case, or `POST /anchor-hash` to forge an evidence anchor.

Two smaller issues in the same file worth fixing alongside this: it loads the main server's `.env` via a relative path (`dotenv.config({ path: path.join(__dirname, '../server/.env') })`), which only works because both services happen to be checked out side-by-side in the same monorepo folder — it'll silently fail to find `DATABASE_URL` the moment this service is deployed independently (its own Dockerfile doesn't exist yet either, unlike the two Python services — it currently runs via the generic `oven/bun:1` image with a bind-mounted volume in `docker-compose.yml`, which is fine for a demo but won't survive being deployed as its own container image). And it hand-rolls raw SQL against `ledger_anchor`/`WarrantAccess` — tables that are *also* defined and migrated via the main server's Prisma schema. Two independent codepaths writing to the same tables with no shared source of truth for the schema is a drift risk (a Prisma migration that renames a column silently breaks this file's raw SQL with no compile-time warning).

**Fixes:**
- Add `INTERNAL_SERVICE_KEY` env var + a middleware check (matching the Python services' `X-Internal-Service-Key` header pattern) to every route in `ledger-service/index.ts`, and add `INTERNAL_SERVICE_KEY=dev-internal-service-key-123` to `ledger-service`'s block in `docker-compose.yml`.
- Restrict CORS to `env.CLIENT_URL`/the server's own origin instead of the open `cors()` default.
- Give `ledger-service` its own `.env` (own `DATABASE_URL`, not borrowed from `../server/.env`) and its own `Dockerfile`.

### A6. `face-recognition-service`: blocking inference inside `async def` blocks the whole event loop

```python
@app.post("/detect-and-embed")
async def detect_and_embed(file: UploadFile = File(...), key: str = Depends(verify_internal_key)):
    ...
    faces = app.state.face_app.get(img)   # <-- blocking, CPU-bound, runs inline in the event loop
```
FastAPI only offloads a route to its threadpool automatically for a plain `def` handler — an `async def` handler runs directly on the event loop, so this blocking, CPU-bound InsightFace call (`buffalo_l`, `CPUExecutionProvider`, no GPU) freezes the *entire service* for the duration of every single detection, serializing all requests server-wide instead of letting FastAPI handle them concurrently. Compare `ner-service/main.py`'s `extract_entities`, which is correctly a plain `def` (and therefore already gets threadpool offloading for free).

**Fix:** either change `detect_and_embed` to a plain `def` (simplest — let FastAPI's default threadpool handle it, matching `ner-service`'s existing pattern), or explicitly wrap the inference call with `run_in_threadpool` if you need to keep it `async def` for other reasons.

### A7. Smaller items, worth cleaning up in the same pass

- `fallback-query.service.ts`'s "Pattern 2" branch builds `` `MATCH (p:Person {id: "${bestMatch.id}"})...` `` via raw string interpolation while commented *"Execute a parameterized Cypher template"* — it isn't parameterized. Low risk today (`bestMatch.id` is a Prisma cuid, not user-controlled), but it contradicts the parameterized-query discipline used everywhere else and should actually use `$personId` like the rest of the codebase does.
- `lib/pinecone.ts`'s doc-comment says `text-embedding-3-large... 3072-dim vectors`; the code instantiates `text-embedding-3-small` (1536-dim). Harmless since the code is internally consistent, but a landmine for the next person who trusts the comment.
- Add a real typecheck step to CI. `bun run build` does not catch `TS2304`/`TS2322`-class errors (exactly what caused A2 and part of A4). Add `"typecheck": "tsc --noEmit"` to `server/package.json` and a corresponding CI step, and fix whatever it turns up (A2's `finalState` bug would have been caught in under a second).

---

## Part B — Advanced RAG research vs. what's actually in the repo

Current state, confirmed by reading the code: dense-only retrieval (`similaritySearchWithScore` against a single Pinecone index, `text-embedding-3-small`), no reranking step of any kind, no hybrid (keyword/sparse) retrieval. HyDE and Corrective RAG (one bounded rewrite retry) are already implemented and — aside from the case-scoping gap above — well-built.

What's changed in the field since dense-only + HyDE/CRAG was the state of the art:

- **Hybrid retrieval (dense + sparse, fused) is now considered close to mandatory, not optional.** One benchmark cited moving from dense-only to hybrid lifted Mean Reciprocal Rank from 0.410 to 0.486 (+18.5%), at a cost of ~24.5% more query latency<sup>[1]</sup>. Multiple 2026 sources describe pure dense-vector search as "an architectural mistake" at this point<sup>[2]</sup>.
- **Cross-encoder reranking as a second-stage precision layer is now standard** — Cohere Rerank 3.5, Voyage rerank-2.5, Jina Reranker v3, or a self-hosted BGE reranker, applied to the top ~50 candidates before they reach the LLM. One source measured up to 24% average MRR improvement from reranking on TREC, up to 48% in some cases<sup>[3]</sup>. Reranking adds roughly 50-300ms depending on candidate count and model<sup>[1][4]</sup>.
- **Pinecone specifically already hosts both of the above, natively, in the exact stack CrimeNet already uses.** As of Pinecone's "cascading retrieval" release: `pinecone-sparse-english-v0` for sparse/lexical vectors alongside the existing dense ones (single index, `dotproduct` metric, alpha-weighted blend), and hosted rerankers (`pinecone-rerank-v0`, `cohere-rerank-3.5`) callable through Pinecone's own Inference API<sup>[5][6]</sup> — no new vendor, no new vector database, no separate reranking service to stand up.
- **The agentic loop pattern already used here (retrieve → grade → correct → generate) matches what 2026 sources describe as the production-standard approximation of Self-RAG** — wrapping each step in an explicit structured-output evaluation prompt (`is_relevant: true/false`-style JSON), which is exactly what `corrective-rag.service.ts`'s `CragGradeSchema` already does, rather than needing a purpose-trained reflection-token model<sup>[7]</sup>.
- **GraphRAG-style multi-hop traversal is directly relevant given Neo4j is already the graph of record** — CrimeNet's Cypher-generation approach already is a form of this; nothing new needed here beyond A3's fix, though it's worth knowing "knowledge-graph traversal for relation-rich queries" is exactly the 2026-standard justification for the architecture already chosen<sup>[2][4]</sup>.

**What I'd actually add, in priority order:**

1. **Reranking first (Part B, commit 1 below).** Smallest lift — no new index, no reindexing, just an extra API call to Pinecone's own hosted reranker inserted after `similaritySearchWithScore`. Directly improves both the legacy and HyDE-based retrieval paths.
2. **Hybrid dense+sparse second, explicitly opt-in.** This one genuinely requires a new Pinecone index (existing index is almost certainly `cosine` metric; sparse-dense requires `dotproduct`), and a re-embed/re-upsert of everything already ingested — real migration cost, not a toggle. Worth doing before a real deployment, not necessarily before a hackathon demo. I've written it as its own commit so you can decide when to run it.

---

## Part C — Face recognition & document/image quality research vs. what's actually in the repo

### Face recognition

Current state: InsightFace `buffalo_l` (ArcFace-family, a solid, current, open-weight choice), CPU-only, no quality filtering beyond `det_score >= 0.65` implied only indirectly by `FACE_MATCH_THRESHOLDS` on the embedding cosine-similarity score — the detector's own `det_score` (how confident InsightFace is that the detected region is actually a well-formed face) is returned by `face-recognition-service` but never checked anywhere downstream. No restoration or super-resolution step for low-quality inputs.

Research findings, specific to exactly this use case (Indian law-enforcement, CCTV-quality inputs):
- A 2026 paper titled *"PATROL'S PAL: Anomaly Face Recognition from Low-Quality CCTV Footage"*, tested on CCTV footage supplied by a Tamil Nadu district police force, uses GFPGAN specifically to restore low-resolution faces before matching, and reports it turns previously-unmatchable footage into matchable footage<sup>[8]</sup>. Multiple other 2025-2026 sources confirm the same pattern for CCTV-degraded faces (GFPGAN, GPEN, CodeFormer)<sup>[9][10]</sup>.
- **Important caveat from the research, not just an upside:** restoration models optimized purely for visual/perceptual quality can *hallucinate identity-inconsistent detail* and actually reduce match accuracy if the restoration objective isn't tied to the recognizer itself<sup>[11]</sup>. This isn't a reason to skip restoration — it's a reason to gate it (only restore when quality is genuinely poor, not on every image) and to validate restored-then-matched accuracy isn't worse than matching the original, not to assume more processing is strictly better.
- **Face image quality assessment (FIQA) as a pre-filter is its own established technique**, separate from restoration: reject or down-weight low-quality detections *before* they're ever embedded and stored, rather than restoring everything indiscriminately<sup>[12]</sup>. This is the cheap, low-risk first step CrimeNet is missing entirely right now — `det_score` is already computed and already in the API response, it's just never used.
- **MagFace** produces quality-aware embeddings directly — embedding magnitude itself correlates with image quality, giving a built-in quality signal without a separate restoration pass<sup>[13][14]</sup> — worth knowing about as an alternative/complementary direction to buffalo_l, though switching the underlying model is a bigger lift than what I'm proposing below.

**What I'd actually add:** a `det_score` quality gate (cheap, immediate — this is Part A6's territory really, bundled below) plus an optional GFPGAN restoration pass that only triggers when a face is small/blurry, not unconditionally, with the restored embedding compared against the original to make sure restoration actually helped before using it.

### Document/image "nourishing" — this is a real, confirmed gap, not a nice-to-have

I read the actual extraction code, and there are two concrete problems:

1. **`parsers/image/extract-image-text.ts` feeds the raw uploaded image straight into Tesseract.js with zero preprocessing.** OCR accuracy is extremely sensitive to input quality — the standard preprocessing checklist (deskew, binarize/threshold, denoise, contrast-normalize, ensure ~300 DPI equivalent) is well-established, specifically because raw phone-camera photos of documents (skewed, uneven lighting, noisy) degrade OCR badly without it<sup>[15][16]</sup>. Real Indian police case files — FIRs, chargesheets, panchnama — are very often exactly this: a photo or photocopy of a paper document, not a clean digital scan.
2. **`parsers/pdf/extract-pages.ts` only extracts embedded text layers — it does not OCR at all.** For a scanned/image-only PDF (extremely common for older case files), every page returns empty text and gets silently dropped (`process-source.service.ts`'s own comment already flags this: *"the file may be blank or entirely image-based without detectable content"*). This means scanned FIRs currently contribute **zero** content to the knowledge graph or vector index — not degraded content, none at all.

**`ocrmypdf`** is the mature, purpose-built open-source tool for exactly problem #2 — it wraps Tesseract with `--deskew --clean --force-ocr`, detects pages with no text layer and OCRs just those, and is specifically documented as solving this exact "scanned PDF has no searchable text" problem<sup>[17]</sup>. For problem #1, the standard preprocessing pipeline (grayscale → deskew via Hough-transform or Tesseract's own OSD → adaptive/Otsu thresholding → CLAHE contrast → denoise) is well-documented and typically implemented with OpenCV or Leptonica (the same library Tesseract itself uses internally for binarization)<sup>[16][18]</sup>.

**What I'd actually add:** a fourth Python microservice (matching the existing `face-recognition-service`/`ner-service` pattern exactly — same `INTERNAL_SERVICE_KEY` auth, same FastAPI shape) that does image preprocessing + OCR fallback, called from the ingestion pipeline whenever (a) an uploaded image is about to be OCR'd, or (b) a PDF page comes back with no extractable text from `pdf-parse`. This keeps the CV-heavy work in Python (where the tooling is), consistent with how face recognition and NER are already split out.

---

## Part D — Feature ideas, grounded in where the Indian government is actually pointed

I searched for what's actually happening with CCTNS/NAFIS in 2026 rather than guessing at generic "crime analytics" features, since you mentioned wanting to eventually sell this to government.

Relevant, current facts: MHA told a parliamentary committee (report tabled March 30, 2026) that **CCTNS 2.0 is explicitly being built with predictive policing and "risk scoring of entities"**<sup>[19]</sup>; the stated AI direction is **risk-terrain modelling** (crime history + social/local factors → predicted hotspots)<sup>[20]</sup>; **NAFIS** (fingerprints) and **AFRS** (facial recognition) are being formally linked into CCTNS as of 2026<sup>[21]</sup>; and **e-Forensics 2.0** is explicitly framed around **"preservation of the chain of custody, strengthening the evidentiary value of forensic investigations"**<sup>[22]</sup> — i.e., the government's own stated roadmap is asking for almost exactly what CrimeNet already has pieces of (a knowledge graph, face matching, a geospatial risk-recompute job, an evidence ledger), just not yet positioned or polished that way.

This reframes a few things:

- **The ledger service being a "mock blockchain" is a bigger problem for a government pitch than it looks.** e-Forensics 2.0's own stated goal is real evidentiary chain-of-custody integrity. If CrimeNet's pitch says "blockchain" and a technical reviewer opens `ledger-service/index.ts` and finds `generateMockTxId()` returning `crypto.randomBytes` dressed up as a `0x...` hash with no actual chaining between entries, that's a credibility problem, not a demo detail. The fix that's actually buildable in the time you have: make each new ledger entry's stored hash include the *previous* entry's hash (a genuine hash-chain — the same integrity primitive blockchains and Git both use), so tampering with any historical row is detectable by walking the chain, and be honest that it's a cryptographic hash-chain, not a distributed blockchain. This is a real, defensible, buildable claim instead of a mock one.
- **`zone-risk-recompute.ts` already exists** — it's a small file (45 lines) doing geospatial risk computation. This lines up directly with the "risk-terrain modelling" language MHA is using. Worth expanding and *foregrounding* in a pitch far more than building something net-new.
- **IndicNER (8+ Indian languages) is a genuine, real differentiator** most Western-built analytics tools don't have, and it's already built. Worth leading with, not burying.
- **The human-in-the-loop write-approval flow (LangGraph `interrupt()`)** is a strong "responsible/accountable AI" story for a government buyer worried about an LLM unilaterally editing a case file — also already built, just needs A3/A4 fixed and the UI showing resolved names instead of raw IDs (see commit below) to actually be trustworthy in practice, not just in the architecture diagram.

**New/extended features worth building, in rough priority order:**

1. **Real hash-chain ledger** (fixes the honesty problem above) — Part D, commit 1.
2. **Cross-case person/subject similarity search** — CrimeNet already generates face embeddings and case-narrative embeddings; right now, search is always scoped to one case (correctly, for RBAC). A *cross-case* search — "does this face, or this exact phone number/MO pattern, appear in any other case this investigator is cleared for?" — reuses infrastructure that already exists and is exactly the kind of "connect the dots across an investigator's own caseload" feature that wins hackathon judges over and maps directly to CCTNS's own stated "identify inter-state criminal networks" goal<sup>[23]</sup>. `crossCaseSearch` RBAC permission already exists in the codebase (`rbac.policy.ts` — used by `handleNlQuery`'s existing `crossCase` flag) — this is extending something already partially wired, not building from zero.
3. **Provenance/explainability surfaced in the chat UI** — the API already returns `ragGrade`/`ragContextUsed`/`ragContext` (once Part A is fixed), but `agent-chat-panel.tsx` never displays them. For a tool whose output might end up referenced in a chargesheet, "show your work" (which excerpts, or absence of any, backed this specific answer) is both a trust feature and — given India's evidentiary/judicial-scrutiny context — plausibly a legal-defensibility requirement, not just nice UX.
4. **Show resolved names, not raw IDs, in the write-approval card** — `agent-chat-panel.tsx` currently renders `Link Person (clx82h3...) to Evidence (clx91k2...)` — an investigator can't meaningfully approve or reject a change they can't read. This is a genuine safety gap in the human-in-the-loop control, not just a UX one: the entire point of `interrupt()`-based approval is a human who can actually evaluate what they're approving.

I'm not writing a commit for CCTNS/NAFIS data-model interoperability itself — that needs an actual copy of the CCTNS/NAFIS export schema and a real procurement conversation, not a guess from me. But it's the one strategic thing worth you personally chasing down if a government conversation gets serious: interoperability, not replacement, is what makes a procurement conversation tractable.

---

## Sources

[1] denser.ai, "Hybrid Search for RAG: Combining BM25 and Dense Vector Search (2026 Guide)" · [2] futureagi.com, "RAG Architecture 2026: Patterns, Code, and Eval" · [3] pinecone.io/blog/cascading-retrieval · [4] jobsbyculture.com, "Agentic RAG in 2026" · [5] thenewstack.io, "Pinecone Revamps Retrieval Capabilities" (Feb 2026) · [6] pinecone.io/learn/hybrid-search-intro · [7] jobsbyculture.com (Self-RAG production approximation) · [8] Krishnamurthy et al., "PATROL'S PAL: Anomaly Face Recognition from Low-Quality CCTV Footage," Springer CVIP 2024 proceedings (2026) · [9] "Identity-Preserving Face Restoration for Low-Resolution CCTV Images," J. Eng. Sci. Tech. Special Issue 2/2026 · [10] Komputika Jurnal Sistem Komputer, GFPGAN face-detection quality study (2025) · [11] arXiv:2608.06580, "Improving Low-Resolution Face Recognition under Limited Data" (2026) · [12] arXiv:2507.15961, "A Lightweight Face Quality Assessment Framework" (2025) · [13] arXiv:2304.10066, "Recognizability Embedding Enhancement...and Quality Estimation" · [14] arXiv:2308.07967, "Boosting Cross-Quality Face Verification using Blind Face Restoration" · [15] docparser.com, "Improve OCR Accuracy With Advanced Image Preprocessing" · [16] medium.com/technovators, "Survey on Image Preprocessing Techniques to Improve OCR Accuracy" · [17] linuxcommandlibrary.com, ocrmypdf manual · [18] iri.com, "Preprocessing Images to Improve OCR & DarkShield Results" · [19] medianama.com, "India Explores AI Policing Tools Under CCTNS 2.0" (Apr 2026) · [20] the420.in, "Home Ministry Plans AI Integration Into CCTNS 2.0" (Apr 2026) · [21] digitalpolice.gov.in, CCTNS "About Us" (NAFIS/AFRS linkage) · [22] civilservicepala.org, "NCRB Digital Criminal Justice Ecosystem" (e-Forensics 2.0) · [23] news.tulsian.ai, "MHA Launches NCRB Crime Tech Applications" (inter-state network identification).

---

## How to use the prompts below

Same approach as before: one prompt per commit, paste each into Antigravity in order, review the diff, move to the next. **Every prompt below ends with an explicit instruction to stage and commit before finishing — Antigravity should never end a prompt's work with uncommitted changes.** Part A is not optional or reorderable — nothing in Part B/C/D will behave correctly until Part A is merged, since the feature they're extending is currently unreachable. Parts B, C, and D can be done in any order relative to each other, and skipped/deferred individually if you're short on time before a deadline.

---

## PART A — CRITICAL HOTFIXES

### A-Commit 1 — Fix missing session-user extraction in the NL-query controller

```
Context: CrimeNet server (server/src/controllers/nl-query.controller.ts).
Read the whole file first, specifically handleResumeQuery (the last
function in the file) — it correctly does:
  const sessionUser = (req as any).session?.user as Record<string, unknown> | undefined;
  if (!sessionUser) throw AppError.unauthorized('Not authenticated');
  const user = { id: sessionUser.id as string, role: sessionUser.role as string, policeStationId: sessionUser.policeStationId as string | undefined };

handleNlQuery and handleChatQuery (the first two functions in the same
file) both reference `user.id` and `sessionUser?.['role']` WITHOUT ever
declaring `sessionUser` or `user` — this is a real bug, not a
type-checking nitpick: both functions throw `ReferenceError` on every
single request right now, meaning /api/nl-query and /api/nl-query/chat
are both completely broken.

Fix both functions:
1. In handleNlQuery, immediately after the `caseId`/`question` destructure
   and required-field check, add the same sessionUser/user extraction
   pattern used in handleResumeQuery (unauthenticated → throw
   AppError.unauthorized('Not authenticated'), matching this file's
   existing error-handling style). Do this BEFORE the `const userId =
   user.id` line that already exists.
2. Do the same in handleChatQuery.
3. Don't change handleResumeQuery — it's already correct; use it as your
   reference implementation for the other two.
4. Check server/src/controllers/case.controller.ts and
   entity-recognition.controller.ts for the exact same pattern used
   elsewhere in the codebase, to make sure your fix matches established
   convention rather than inventing a new style.

Do not touch anything about the RAG pipeline logic itself in this
commit — this is purely restoring the missing auth-extraction lines.
If there's an existing test file for this controller, run it; if there
isn't one, that's fine, this fix is a pure hotfix and doesn't need new
test coverage to be worth landing immediately.

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `fix(nl-query): restore missing session-user extraction in handleNlQuery/handleChatQuery`
```

---

### A-Commit 2 — Fix the `finalState`/`currentState` bug in `submitChatQuery`

```
Context: CrimeNet server (server/src/nl-query/query-graph.service.ts).
In the function `submitChatQuery`, `const currentState = snapshot.values
as QueryGraphState;` is declared, but everywhere after that line the code
references `finalState` instead (finalState.cypherError,
finalState.results, finalState.cypher, finalState.ragContext,
finalState.ragGrade, finalState.ragContextUsed,
finalState.cypherAttempts, finalState.hypotheticalDocument) —
`finalState` was never declared in this function, so every one of those
references throws `ReferenceError: finalState is not defined` at
runtime. This breaks every plain read query that goes through the
agentic pipeline (anything that doesn't trigger a write-proposal
interrupt).

Note that `resumeChatQuery`, later in the same file, already correctly
declares `const finalState = newSnapshot.values as QueryGraphState;` —
use that as your reference for the correct variable name.

Fix: rename every occurrence of `currentState` to `finalState` within
`submitChatQuery` specifically (do not touch `resumeChatQuery`'s
correct, separate declaration, and do not touch the OTHER
`currentState` declaration inside `resumeChatQuery`'s role-check block
just above it — that one is a different, correctly-used variable in a
different function; only fix `submitChatQuery`'s).

After fixing, run `bun test src/nl-query/query-graph.service.test.ts` —
the test 'processes a read question normally without triggering
write-proposal node' should now pass; if it was already passing before
your fix somehow, stop and tell me why, since based on reading the code
this should not have been possible.

While you're in this function, also add `await addMessage(...)` calls
are already present after the fix (they were unreachable before due to
the crash) — verify they still make sense in the corrected control flow
and don't need adjustment.

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `fix(nl-query): fix ReferenceError from finalState/currentState typo in submitChatQuery`
```

---

### A-Commit 3 — Restore case-scoping and entity resolution in the agentic LangGraph path

```
Context: CrimeNet server. This is the most important fix in this whole
session — read this whole prompt before starting.

server/src/nl-query/cypher-generator.service.ts (the LEGACY path) is
careful about case isolation: it calls `resolveMentionsInCase(question,
caseId)` to resolve names like "Rahul" to specific `$personId_N`
parameters scoped to that case, builds a `caseScopeRule` string that's
injected into its prompt (CYPHER_PROMPT) mandating `$caseId` appear in
every MATCH clause, passes `params = { caseId, ...resolved mention
params }` into `executeNeo4jCypher`, and `validateCypherString` rejects
any query missing a literal `$caseId` reference (unless crossCaseAllowed
is explicitly true).

server/src/nl-query/query-graph.service.ts (the NEW agentic/LangGraph
path) does none of this in its `generateCypher`/`executeCypher` nodes:
- `AGENTIC_CYPHER_PROMPT` has no case-scoping rule — compare its 5 rules
  to CYPHER_PROMPT's, which has an explicit {caseScopeRule} slot.
- `executeCypher` calls `executeNeo4jCypher(state.cypher)` with NO
  second (params) argument, so even a query that happens to reference
  `$caseId` would fail at Neo4j's parameter-binding step, since nothing
  is ever bound to it.
- `resolveMentionsInCase` is never called anywhere in this file.

Fix, keeping the two prompt/schema constants separate (don't merge
AGENTIC_CYPHER_PROMPT and CYPHER_PROMPT into one — they serve two
different call sites with different context-injection needs, and
merging them risks breaking the legacy path):

1. In query-graph.service.ts, add a case-scoping rule to
   AGENTIC_CYPHER_PROMPT, matching the language and strictness of
   CYPHER_PROMPT's {caseScopeRule} in cypher-generator.service.ts:
   "You MUST include `$caseId` in your MATCH clauses to restrict
   edges/nodes to the target case... Your query will be rejected if it
   lacks $caseId." Add this as a new numbered rule in
   AGENTIC_CYPHER_PROMPT, and add a `{caseId}` (or reuse the existing
   caseId in state — see step 2) reference so the LLM can see which
   case it's scoped to.

2. Import `resolveMentionsInCase` from `./cypher-generator.service.js`
   into query-graph.service.ts. In the `generateCypher` node function,
   before calling `runTextLlm`, call
   `const { resolved, clarificationNeeded } = await
   resolveMentionsInCase(state.question, state.caseId);` — if
   `clarificationNeeded` is set, short-circuit and return it as the
   node's output (add a `clarificationNeeded` field to
   QueryGraphAnnotation's state if it isn't already there — check
   NlQueryResponse's shape in cypher-generator.service.ts for the field
   name to reuse) rather than proceeding to generate Cypher.
   Build `params = { caseId: state.caseId, ...resolvedMentionParams }`
   exactly the way `executeNlQuery` in cypher-generator.service.ts
   already does it (copy that pattern, including the
   `paramInstructions` text injected into the prompt telling the LLM
   which $personId_N parameter to use for each resolved mention),
   and store this params object in state (add a `cypherParams` field to
   QueryGraphAnnotation).

3. In `executeCypher`, change the call from
   `executeNeo4jCypher(state.cypher)` to
   `executeNeo4jCypher(state.cypher, state.cypherParams ?? { caseId: state.caseId })`.

4. Update query-graph.service.test.ts's mocks: it currently mocks
   `cypher-generator.service.js` with only `{ GRAPH_SCHEMA,
   executeNeo4jCypher }` — add a mock for `resolveMentionsInCase` too
   (e.g. `resolveMentionsInCase: mock(() => Promise.resolve({ resolved: [] }))`)
   so the existing tests don't break, and verify `executeNeo4jCypher`'s
   mock is called with a second argument containing `caseId` in at
   least one test (add an assertion for this — this is the exact
   regression this commit fixes, so it should be directly tested, not
   just incidentally covered).

5. Run the full nl-query test suite (`bun test src/nl-query/`) and
   confirm everything passes before finishing.

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `fix(nl-query): restore case-scoping and entity resolution in the agentic LangGraph pipeline`
```

---

### A-Commit 4 — Fix the write-proposal executor: missing imports, invalid audit enum, unconstrained relationship/asset types

```
Context: CrimeNet server (server/src/nl-query/graph-write-executor.service.ts
and server/src/nl-query/query-graph.service.ts). Three separate bugs to
fix in one focused commit since they're all in the write-approval path:

1. MISSING IMPORTS: `executeImportCsv` in graph-write-executor.service.ts
   calls `downloadFromR2(...)`, `importCdrFile(...)`, and
   `importTransactionFile(...)` but the file only imports `neo4jDriver`,
   `prisma`, `logAuditAction`, and the `WriteProposal` type — none of
   those three functions are imported. They exist at
   `../lib/r2.js` (downloadFromR2), `../services/cdr-import.service.js`
   (importCdrFile), and `../services/transaction-import.service.js`
   (importTransactionFile) — add the three missing import statements at
   the top of the file, matching this file's existing import style.

2. INVALID AUDIT ENUM VALUE: every write-execution function in this file
   calls `logAuditAction({ action: 'GRAPH_WRITE' as any, ... })`. Check
   server/prisma/schema.prisma's `enum AuditAction` — there is no
   GRAPH_WRITE value (READ, WRITE, FACE_MATCH_QUERY, FACE_MATCH_CONFIRM,
   FACE_MATCH_REJECT, CASE_EXPORT, GRAPH_QUERY, NL_QUERY, LOGIN,
   WARRANT_ESCALATION only). The `as any` is silencing a genuine
   TypeScript error, and every approved write proposal will throw a
   Postgres invalid-enum-value error at the logging step, right after
   the Neo4j write has already succeeded.
   Fix: add `GRAPH_WRITE` as a new value to the `AuditAction` enum in
   schema.prisma, run `bunx prisma migrate dev --name add_graph_write_audit_action`
   (or the project's equivalent migration command — check
   server/package.json and any existing migration docs for the exact
   convention used in this repo), then remove all four `as any` casts in
   graph-write-executor.service.ts now that `'GRAPH_WRITE'` is a valid
   value.

3. UNCONSTRAINED relationshipType/assetType (Cypher injection surface):
   In query-graph.service.ts's WriteProposalSchema, `relationshipType`
   and `assetType` are typed as plain `z.string()` for all four proposal
   variants, but in graph-write-executor.service.ts they get
   string-interpolated directly into Cypher relationship-type and
   node-label positions (backtick-quoted identifiers) — Neo4j has no way
   to parameterize a relationship type or label, so this is a real
   injection surface with no allow-list today, reachable via
   LLM-generated proposals (which could themselves be influenced by
   adversarial content embedded in ingested evidence documents).
   Fix: in WriteProposalSchema, change:
   - LinkPersonToEvidence's relationshipType to
     `z.enum(['MENTIONED_IN', 'ASSOCIATED_WITH'])` (matching what the
     WriteProposal TypeScript type already claims it should be)
   - LinkPersonToPerson's relationshipType to
     `z.enum(['ASSOCIATED_WITH', 'CO_OCCURRED_WITH'])` — check
     GRAPH_SCHEMA in cypher-generator.service.ts for the exact full set
     of valid Person-Person edge types already used elsewhere in this
     codebase, and use that set rather than guessing
   - LinkPersonToAsset's assetType to
     `z.enum(['Phone', 'BankAccount', 'Vehicle'])` (the asset node
     labels already declared in GRAPH_SCHEMA)
   Update the `WriteProposal` TypeScript union type at the top of
   query-graph.service.ts to match the newly-narrowed Zod types exactly
   (it should already mostly match for LinkPersonToEvidence — extend the
   same treatment to the other two). As defense-in-depth on top of the
   enum (in case someone extends these enums later without thinking
   about the injection angle again), add a runtime regex check
   (`/^[A-Z_]+$/`) immediately before the string interpolation in
   graph-write-executor.service.ts as a second guard, with a clear
   comment explaining why it's there even though the enum should already
   make it unreachable.

4. Update graph-write-executor.service.test.ts and
   query-graph.service.test.ts to reflect the new enum-constrained
   proposal shapes in their existing test fixtures (they currently use
   free-form strings like 'ASSOCIATED_WITH' for relationshipType, which
   should still be valid values in the new enums — verify this rather
   than assuming, since if any existing test fixture uses a
   relationshipType/assetType value NOT in your new enum, that's a sign
   you need to add that value to the enum rather than the test being
   wrong). Add a new test case confirming a proposal with a
   deliberately malformed relationshipType (e.g. containing a backtick)
   is rejected by Zod validation before ever reaching
   graph-write-executor.service.ts.

Run `bun test` for the full server test suite and confirm everything
passes before finishing.

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `fix(nl-query): fix missing imports, invalid audit enum, and Cypher-injection surface in write-proposal execution`
```

---

### A-Commit 5 — Secure `ledger-service`: authentication, CORS, and deployment coupling

```
Context: CrimeNet repo root, ledger-service/ (a small standalone Express
+ pg service, NOT part of the main server's Bun/Prisma codebase, though
it shares the same Postgres database via DATABASE_URL). Compare
ner-service/main.py and face-recognition-service/main.py: both require
an INTERNAL_SERVICE_KEY header on every route via a verify_internal_key
dependency, and docker-compose.yml sets
INTERNAL_SERVICE_KEY=dev-internal-service-key-123 for both of them.
ledger-service gets no such environment variable in docker-compose.yml,
and ledger-service/index.ts has NO authentication check on any of its
five routes (/anchor-hash, /verify-hash, /grant-access, /verify-warrant,
/tx-history) — anyone who can reach port 3002 can currently call
POST /grant-access to grant themselves warrant access to any case, or
POST /anchor-hash to forge an evidence-integrity anchor. It also calls
`app.use(cors())` with no origin restriction at all.

Fix:

1. Add `const INTERNAL_SERVICE_KEY = process.env.INTERNAL_SERVICE_KEY;`
   near the top of ledger-service/index.ts, with a startup check that
   throws/exits if it's missing (matching the fail-fast pattern already
   used in face-recognition-service/main.py:
   `INTERNAL_SERVICE_KEY = os.environ["INTERNAL_SERVICE_KEY"]`, which
   throws at import time if unset — replicate that fail-fast behavior in
   this Node service too, don't let it start silently misconfigured).
   Add an Express middleware that checks the `x-internal-service-key`
   header against this value and returns 401 if it doesn't match, and
   apply it to all five routes (`app.use(verifyInternalKey)` before the
   route definitions, or per-route — match whichever style is cleaner
   given this file's existing structure).

2. Restrict CORS: replace `app.use(cors())` with
   `app.use(cors({ origin: process.env.ALLOWED_ORIGIN || 'http://localhost:4000' }))`
   — this service should only ever be called server-to-server from the
   main CrimeNet server, never directly from a browser, so lock it down
   accordingly rather than leaving it wide open.

3. Add `INTERNAL_SERVICE_KEY=dev-internal-service-key-123` to
   ledger-service's environment block in docker-compose.yml (matching
   the value already used for ner-service/face-recognition-service in
   dev), and add `ALLOWED_ORIGIN` if you introduce that variable in step
   2.

4. Find wherever the main server calls ledger-service's HTTP endpoints
   (search server/src for the ledger-service base URL, likely in
   ledger-client.service.ts or similar based on the import in
   evidence-anchoring.service.ts) and add the
   `x-internal-service-key` header to those outgoing requests, reading
   the key from `env.INTERNAL_SERVICE_KEY` (already in server/src/env.ts)
   so the main server can actually authenticate against the now-secured
   ledger-service.

5. Give ledger-service its own `.env` file (create
   ledger-service/.env.example) instead of loading
   `../server/.env` via a relative path — that coupling only works
   because both services happen to be checked out side-by-side today,
   and breaks the moment this service is deployed independently. Include
   DATABASE_URL, INTERNAL_SERVICE_KEY, and ALLOWED_ORIGIN in the new
   .env.example. Update index.ts's dotenv.config() call to load its own
   local .env instead of `../server/.env`, and update docker-compose.yml
   if needed so ledger-service still gets DATABASE_URL correctly (it
   already does, via docker-compose's own environment block — just
   remove the now-redundant/fragile dotenv path-reach-into-another-service
   line from index.ts once docker-compose's env vars are confirmed
   sufficient).

6. Give ledger-service its own Dockerfile (it currently runs off the
   generic oven/bun:1 image with a bind-mounted volume in
   docker-compose.yml, which works for local dev but won't survive being
   deployed as a standalone image) — a simple multi-stage Bun Dockerfile
   matching the style you'd expect from the other services in this repo.

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `fix(ledger): add internal-service-key auth, restrict CORS, decouple env/deployment from server/`
```

---

### A-Commit 6 — Fix blocking event loop + add quality gating in `face-recognition-service`

```
Context: face-recognition-service/main.py (a FastAPI service using
InsightFace's buffalo_l model, CPUExecutionProvider, no GPU).

BUG: `detect_and_embed` is declared `async def`, but calls
`app.state.face_app.get(img)` directly inside it — a blocking, CPU-bound
call. FastAPI only offloads a route handler to its threadpool
automatically when the handler is a plain `def`; an `async def` handler
runs directly on the event loop, so this blocking inference call freezes
the entire service for its duration, serializing every request
server-wide. Compare ner-service/main.py's `extract_entities`, which is
correctly a plain `def` and therefore already gets threadpool offloading
for free.

Fix: change `async def detect_and_embed(...)` to a plain
`def detect_and_embed(...)` (drop the `async`, and correspondingly drop
the `await` on `file.read()` — since this is no longer an async
function, read the file contents via `file.file.read()` or receive the
file as `bytes = File(...)` directly instead of `UploadFile`, whichever
requires the smaller change given FastAPI's sync-route file-upload
handling; check FastAPI's current documented pattern for reading
uploaded file bytes in a synchronous (non-async) path function before
deciding). Verify `verify_internal_key`'s dependency signature still
works correctly when the route it's used on becomes sync (it doesn't
need to change, but confirm).

QUALITY GATING: InsightFace's `.get(img)` already returns a `det_score`
per detected face (visible in `detect_and_embed`'s existing response
building: `"det_score": float(face.det_score)`), but nothing anywhere in
the pipeline currently filters on it — a low-confidence, poorly-formed
face detection gets embedded and returned with equal weight to a clean
one. Add a minimum detection-quality threshold:
1. Add a `MIN_DET_SCORE = 0.5` constant near the top of main.py (near
   the existing MAX_IMAGE_BYTES/MAX_IMAGE_DIM constants), with a comment
   explaining it filters out low-confidence face detections before they
   ever reach the embedding/matching pipeline downstream.
2. In the `results.append(...)` loop, skip any `face` whose
   `face.det_score < MIN_DET_SCORE` rather than including it.
3. Make this threshold configurable via an env var
   (`MIN_FACE_DET_SCORE`, parsed with a sane default matching the
   constant above) rather than hardcoded, so it can be tuned without a
   code change once there's real data to tune against.

Update requirements.txt or any test file if either change affects them.
If this service has no existing tests, don't add a full test suite in
this commit — just make sure the two fixes above are correct by reading
them carefully; a broader test-coverage pass for this service can be a
separate future task.

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `fix(face-recognition): stop blocking the event loop on inference, add detection-quality threshold`
```

---

### A-Commit 7 — Fix the misleading "parameterized" Cypher in fallback-query, add real typecheck to CI

```
Context: two small, unrelated cleanups bundled into one hygiene commit.

1. server/src/nl-query/fallback-query.service.ts, "Pattern 2" (1-hop
   connections), builds:
     const cypher = `MATCH (p:Person {id: "${bestMatch.id}"})-[r]-(neighbor) RETURN type(r) AS relType, neighbor LIMIT 50`;
   while the surrounding comment says "Execute a parameterized Cypher
   template using the resolved Person ID" — it isn't parameterized, it's
   string-interpolated. Low risk today since bestMatch.id is a
   Prisma-generated cuid, not user input, but it's inconsistent with the
   parameterized-query discipline used everywhere else in this codebase
   (see executeNeo4jCypher's `params` argument, used correctly in
   cypher-generator.service.ts). Fix: change this to
   `executeNeo4jCypher('MATCH (p:Person {id: $personId})-[r]-(neighbor) RETURN type(r) AS relType, neighbor LIMIT 50', { personId: bestMatch.id })`
   using the existing `params` argument of `executeNeo4jCypher` (check
   its signature in cypher-generator.service.ts — it already accepts a
   params object as its second argument), and correct the comment to
   accurately describe what the code now does.

2. .github/workflows/ci.yml's server job has a step labeled
   "Build server (typecheck via build)" running `bun run build` — this
   is inaccurate. `bun build` transpiles TypeScript by stripping types;
   it does not perform TypeScript's actual type-checking (the same way
   esbuild doesn't). This is a real gap: a class of bug (referencing an
   undeclared variable, which TypeScript would catch instantly as
   "Cannot find name") can currently ship to main undetected by CI.
   Fix:
   a. Add a `"typecheck": "tsc --noEmit"` script to server/package.json
      (check if a tsconfig.json with appropriate settings already exists
      in server/ — it should, given this is an existing TypeScript
      project; if strict mode isn't already enabled, don't enable it in
      this commit, that's a separate, bigger decision — just add the
      script using whatever tsconfig already exists).
   b. Add a "Typecheck" step to the CI workflow's server job, running
      `bun run typecheck`, placed BEFORE the "Build server" step (fail
      fast on type errors before spending time on a full build), and fix
      the misleading comment on the build step to just say
      "# Build server" without the inaccurate "(typecheck via build)"
      parenthetical.
   c. Run `bun run typecheck` locally against the current state of the
      codebase (after all of A-Commits 1 through 6 have already landed)
      and fix any type errors it surfaces that aren't already covered by
      this session's other commits — report what you find before fixing
      anything unexpected, since a genuinely large number of new errors
      might indicate this needs its own separate commit rather than
      being folded into this one.

3. While you're in server/src/lib/pinecone.ts anyway from other commits
   in this session, fix its doc comment: it currently says
   "OpenAI embeddings using `text-embedding-3-large`... Produces
   3072-dim vectors" directly above code that instantiates
   `text-embedding-3-small` (which is actually 1536-dim). Correct the
   comment to describe the model actually being used, not the one it
   used to describe.

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `chore(ci): add real typecheck step, fix misleading comments and unparameterized fallback query`
```

---

## PART B — ADVANCED RAG UPGRADES

### B-Commit 1 — Add Pinecone-hosted reranking after retrieval

```
Context: CrimeNet server. Pinecone (already the vector store used
throughout this codebase via server/src/lib/pinecone.ts) now hosts
reranking models directly through its Inference API — both
`pinecone-rerank-v0` (Pinecone's own model) and `cohere-rerank-3.5` —
callable without standing up any new service or vendor. Right now,
narrative-vector.service.ts's `searchCaseNarrative` and
hyde.service.ts's `retrieveWithHyde` both return raw
`similaritySearchWithScore` results with no reranking step at all.

Before writing any code: check the currently-installed
`@pinecone-database/pinecone` package version in server/package.json,
and look at its type definitions / README under node_modules for the
exact current method name and call shape for reranking (likely something
like `pinecone.inference.rerank(...)`, but verify against what's
actually installed rather than assuming — this SDK's surface for
inference/reranking has changed across versions, same caution that
applied to the mem0ai SDK in an earlier session).

1. Add two new env vars to server/src/env.ts and server/.env.example:
     RAG_RERANK_ENABLED=true   # z.enum(['true','false']).optional().default('true') pattern, or z.coerce.boolean()
     RAG_RERANK_MODEL=pinecone-rerank-v0   # z.string().optional().default('pinecone-rerank-v0')
     RAG_RERANK_TOP_N=5        # how many reranked results to keep after reranking a larger candidate set

2. In narrative-vector.service.ts, change `searchCaseNarrative` to
   over-fetch a larger candidate set from Pinecone (e.g. `k * 4` or a
   fixed top-20, whichever the installed SDK's rerank call expects as
   reasonable input size — check its docs), then, if
   `env.RAG_RERANK_ENABLED`, pass those candidates through Pinecone's
   rerank call with `query` set to the original semantic query text, and
   return only the top `env.RAG_RERANK_TOP_N` reranked results instead
   of the raw similarity-search order. If reranking fails for any reason
   (API error, unexpected response shape), log a clear
   `[narrative-vector]` prefixed warning and fall back to the
   un-reranked top-k results rather than throwing — reranking should be
   a quality enhancement, not a new failure mode for the whole query
   pipeline.

3. Since `retrieveWithHyde` in hyde.service.ts calls
   `searchCaseNarrative` internally, it gets reranking for free once
   step 2 is done — verify this is actually true by reading the call
   chain, rather than assuming, and add a short code comment noting
   that HyDE's retrieval is reranked via the underlying
   searchCaseNarrative call.

4. Add or update tests for `searchCaseNarrative` to cover both the
   reranking-enabled and reranking-disabled (`RAG_RERANK_ENABLED=false`)
   paths, and the graceful-fallback-on-rerank-failure path.

Run the full nl-query test suite and confirm everything passes.

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `feat(rag): add Pinecone-hosted reranking after narrative retrieval`
```

---

### B-Commit 2 — Hybrid dense+sparse retrieval (opt-in, requires a new Pinecone index)

```
Context: CrimeNet server. This is a bigger, genuinely opt-in change —
say so explicitly if you think it's not worth doing before a deadline,
don't just do it because it's next in the list. Read this whole prompt
before starting, since it involves a real data-migration decision, not
just new code.

Current retrieval is dense-vector-only (OpenAI text-embedding-3-small,
cosine-metric Pinecone index). 2026 hybrid-search benchmarks show hybrid
dense+sparse retrieval, fused, measurably outperforms dense-only —
particularly on entity-specific, keyword-heavy queries (exact phone
numbers, vehicle plates, specific names) which are extremely common in
this system's actual query patterns. Pinecone supports this natively via
a single sparse-dense index using its `pinecone-sparse-english-v0` model
alongside the existing dense embeddings, IF the index metric is
`dotproduct` — the existing index is almost certainly `cosine` (check
its actual configured metric via the Pinecone console or API before
assuming), and Pinecone does not support changing an index's metric
in-place, so this requires a NEW index, not a config change to the
existing one.

1. Add env vars: `PINECONE_HYBRID_INDEX_NAME` (optional, unset by
   default) and `RAG_HYBRID_SEARCH_ENABLED` (default `false`) to
   server/src/env.ts and .env.example, with a comment explaining hybrid
   search requires a separate dotproduct-metric index and a full
   re-embed/re-upsert of existing content — it is not a drop-in toggle
   on the existing index.

2. Add a new function to lib/pinecone.ts,
   `getHybridVectorStore(namespace: string)`, that connects to
   `env.PINECONE_HYBRID_INDEX_NAME` instead of the existing
   `env.PINECONE_INDEX_NAME`, and generates both dense embeddings (reuse
   the existing `embeddings` OpenAIEmbeddings instance) and sparse
   vectors via Pinecone's hosted `pinecone-sparse-english-v0` model
   (check the installed `@pinecone-database/pinecone` SDK's current
   inference API for exactly how to generate sparse vectors — this may
   or may not be wrapped by `@langchain/pinecone`'s `PineconeStore`, so
   you may need to call the raw Pinecone SDK directly rather than going
   through LangChain's abstraction for this specific path; check both
   before deciding).

3. Write a NEW, separate script (server/scripts/reindex-hybrid.ts,
   following the existing pattern in
   server/scripts/import-folder-dataset.ts for how standalone scripts in
   this repo are structured) that reads all existing
   CaseNarrativeEmbedding rows from Postgres and re-upserts them into the
   new hybrid index with both dense and sparse vectors. Do NOT run this
   script automatically as part of any commit — it's an operator-run
   migration tool, gated behind RAG_HYBRID_SEARCH_ENABLED being turned on
   deliberately, not something that runs on deploy.

4. In narrative-vector.service.ts's `searchCaseNarrative`, branch on
   `env.RAG_HYBRID_SEARCH_ENABLED`: if true, use
   `getHybridVectorStore` and Pinecone's alpha-weighted hybrid query
   (add an `RAG_HYBRID_ALPHA` env var, default `0.5`, for tuning the
   dense/sparse blend); if false (the default), keep using the existing
   `getVectorStore` dense-only path exactly as it works today. This must
   be a genuinely safe, zero-risk-by-default toggle — the existing path
   should be completely unaffected when the flag is off.

5. Document in a short new section of docs/rag-pipeline.md: what hybrid
   search is, why it needs a new index, how to run the reindex script,
   and that it's off by default until an operator deliberately runs the
   migration and flips the flag.

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `feat(rag): add opt-in hybrid dense+sparse retrieval via a new Pinecone index`
```

---

### B-Commit 3 — Surface RAG provenance and resolved names in the agent chat UI

```
Context: CrimeNet client (client/features/agent-chat/). Two separate,
related UX/trust gaps in the same component, bundled into one commit
since they touch the same files:

1. PROVENANCE: the server API already returns `ragGrade`,
   `ragContextUsed`, and `ragContext` (the actual retrieved excerpts, or
   lack thereof) on every agentic query response — check
   query-graph.service.ts's `submitChatQuery` return shape to confirm
   the exact field names once A-Commit 2's fix has landed. None of this
   is currently surfaced in agent-chat-panel.tsx — an investigator has
   no way to see whether an answer was backed by real case-file excerpts
   or produced with `ragContextUsed: false` (no supporting evidence
   found). For a tool whose output might eventually be referenced in a
   chargesheet, this matters more than typical chat-UI polish.
   Add: below each assistant message (not the pending-approval cards,
   just plain answers), a small collapsible section — "Sources (N)" if
   ragContextUsed is true and ragContext has entries, or a visible
   "No supporting case narrative found for this answer" notice
   (matching this app's existing warning/alert visual style — check how
   other low-confidence or degraded-mode states are shown elsewhere in
   the client, e.g. in the fallback-mode NL query display if one
   exists) if ragContextUsed is false. Expanding "Sources" should show
   the actual excerpt text from ragContext, not just a count.

2. RESOLVED NAMES IN WRITE-APPROVAL CARDS: the pending-approval Card in
   agent-chat-panel.tsx currently renders raw database IDs directly,
   e.g. "Link Person (clx82h3...) to Evidence (clx91k2...) as
   ASSOCIATED_WITH" — an investigator cannot meaningfully evaluate a
   proposed write they can't read. This under-cuts the actual safety
   value of the human-in-the-loop approval flow, not just its
   readability.
   Fix: check whether the pending-approval payload returned by the
   server (from the `interrupt()` call in query-graph.service.ts's
   `proposeWrite` node) already includes resolved names, or only raw
   IDs. If only raw IDs, extend the `proposeWrite` node (or add a small
   resolution step just before it) to look up and include the relevant
   Person.fullName / EvidenceFile.fileName / Vehicle.plateNumber /
   Phone.number / BankAccount.number alongside each ID in the interrupt
   payload, then update agent-chat-panel.tsx to render the resolved
   name as the primary label with the ID available only as a secondary
   detail (e.g. a tooltip or small muted text), not the other way
   around.

3. Update client/features/agent-chat/components/agent-chat-panel.test.tsx
   and use-agent-chat.test.tsx to cover both additions.

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `feat(client): surface RAG provenance and resolved names in the agent chat panel`
```

---

## PART C — IMAGE / PDF / FACE QUALITY

### C-Commit 1 — New `document-enhancement-service`: image preprocessing + scanned-PDF OCR fallback

```
Context: CrimeNet repo root. This adds a fourth Python microservice,
matching the existing pattern of face-recognition-service and
ner-service exactly: FastAPI, INTERNAL_SERVICE_KEY header auth via a
verify_internal_key dependency (copy that function verbatim from
ner-service/main.py or face-recognition-service/main.py — it's identical
in both), a /healthz endpoint, its own Dockerfile and requirements.txt,
and an entry in docker-compose.yml with the same
INTERNAL_SERVICE_KEY=dev-internal-service-key-123 value used by the
other two services.

Read server/src/parsers/image/extract-image-text.ts and
server/src/parsers/pdf/extract-pages.ts first — this new service
replaces/augments specific gaps in both:
- extract-image-text.ts currently feeds the raw uploaded image straight
  into Tesseract.js with zero preprocessing (no deskew, no denoise, no
  contrast normalization) — OCR accuracy on real-world phone-camera
  photos of documents (skewed, uneven lighting, noisy — the realistic
  case for scanned FIRs/chargesheets) degrades badly without this.
- extract-pages.ts only extracts embedded PDF text layers via
  `pdf-parse` — it does NOT do OCR at all. A scanned/image-only PDF page
  returns empty text and gets silently dropped by
  process-source.service.ts's existing "skip blank pages" logic — this
  means scanned case files currently contribute ZERO content to the
  knowledge graph, not degraded content, none.

Create document-enhancement-service/ with:

1. Dockerfile and requirements.txt: fastapi, uvicorn, pydantic (matching
   versions already pinned in ner-service/requirements.txt for
   consistency), opencv-python-headless, numpy, pytesseract (or shell
   out to the system `tesseract` binary directly — check which approach
   is simpler given this is a fresh service with no existing Node-side
   Tesseract dependency to stay consistent with), and `ocrmypdf` (the
   mature open-source tool that wraps Tesseract specifically for
   scanned-PDF OCR with built-in --deskew --clean --force-ocr support).

2. main.py with two endpoints, both behind verify_internal_key:
   - POST /enhance-image: accepts an image file, applies a preprocessing
     pipeline (grayscale conversion, deskew via OpenCV — detect skew
     angle via minAreaRect on thresholded text regions or Hough line
     transform, adaptive/Otsu thresholding for binarization, CLAHE for
     local contrast enhancement, light denoising), and returns the
     processed image bytes. Include the same MAX_IMAGE_BYTES/
     MAX_IMAGE_DIM guards already used in face-recognition-service's
     main.py, for the same decompression-bomb/resource-exhaustion
     reasons.
   - POST /ocr-pdf-page: accepts a single rasterized PDF page image
     (the caller — the Node side — is responsible for rendering the
     specific page to an image first; this service doesn't need to
     understand PDF structure, just take an image and OCR it), runs it
     through the same preprocessing as /enhance-image, then Tesseract,
     and returns the extracted text. (Using ocrmypdf directly on a
     whole PDF is also a valid alternative approach for this endpoint —
     decide based on whichever integrates more simply with the
     page-by-page pipeline structure already in
     process-source.service.ts; document whichever choice you make and
     why in a comment.)

3. On the Node side:
   - In extract-image-text.ts, before the existing `runOcr` and
     `runVisionAnalysis` Promise.all, add a call to the new
     document-enhancement-service's /enhance-image endpoint, and OCR the
     *enhanced* buffer instead of the raw one. Add a
     `DOCUMENT_ENHANCEMENT_SERVICE_URL` env var to server/src/env.ts and
     .env.example (matching the pattern of FACE_RECOGNITION_SERVICE_URL/
     NER_SERVICE_URL already there), with a graceful fallback: if the
     enhancement call fails, log a warning and OCR the original
     unenhanced buffer rather than failing the whole extraction — this
     should be a quality improvement, not a new hard dependency.
   - In extract-pages.ts (or in process-source.service.ts, wherever
     makes more sense given the existing "skip blank pages" logic),
     when a page's extracted text is empty, add a fallback: rasterize
     that specific page to an image (check what's already available in
     this codebase for PDF-page-to-image rendering — pdf-parse's
     underlying pdfjs-dist may already support this, or a new small
     dependency may be needed; check before adding anything new) and
     call the new /ocr-pdf-page endpoint instead of silently dropping
     the page. Update the existing "may be blank or entirely
     image-based" warning log to reflect that this fallback was
     attempted, and log whether it succeeded or still came back empty.

4. Add tests for the new fallback logic in both files (mocking the new
   service's HTTP calls the same way existing tests mock
   NER_SERVICE_URL/FACE_RECOGNITION_SERVICE_URL calls).

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `feat(ingestion): add document-enhancement-service for OCR image preprocessing and scanned-PDF fallback`
```

---

### C-Commit 2 — Optional face restoration for low-quality detections, with identity-preservation validation

```
Context: face-recognition-service/main.py. A-Commit 6 already added a
MIN_DET_SCORE quality gate that drops very-low-confidence detections
entirely. This commit adds a middle option: for detections that are low
quality but not so bad they should be dropped, restore the face crop
before embedding rather than either dropping it or embedding it
as-is — but read the caution below before implementing, since
restoration done carelessly can hurt accuracy, not just help it.

Research context (cite this in your code comments so the next person
understands the tradeoff, don't just implement silently): GFPGAN and
similar GAN-based face-restoration models measurably improve downstream
recognition accuracy on genuinely low-quality (CCTV-grade, blurry,
low-resolution) inputs — a 2026 study on Indian CCTV footage
specifically confirms this. But restoration models optimized purely for
perceptual/visual quality can hallucinate identity-inconsistent detail
and actually REDUCE matching accuracy if applied indiscriminately or
trusted blindly. The correct pattern is: only restore when quality is
genuinely borderline (not already good, not so bad restoration can't
help), and validate that the restored embedding is actually at least as
good as the original before using it — not just visually nicer.

Implementation:

1. Add `gfpgan` (or `codeformer`, whichever has a simpler,
   well-maintained Python package for inference-only use — check current
   package health/maintenance status before picking one, since this
   space has several similar projects of varying upkeep) to
   requirements.txt, and a `MID_QUALITY_DET_SCORE_THRESHOLD` env var
   (default e.g. 0.75) marking the boundary between "good enough,
   embed as-is" and "borderline, worth restoring" — distinct from
   A-Commit 6's MIN_DET_SCORE (below which faces are dropped entirely).

2. In detect_and_embed, for each detected face with
   MIN_DET_SCORE <= det_score < MID_QUALITY_DET_SCORE_THRESHOLD: crop the
   face region, run it through the restoration model, re-run InsightFace
   embedding extraction on BOTH the original crop and the restored crop,
   and compare: only use the restored embedding if its own det_score (on
   a fresh detection pass over the restored image) is meaningfully
   higher than the original's — otherwise keep the original embedding.
   This directly implements the "validate, don't blindly trust
   restoration" caution above. Log which path was taken (original vs.
   restored) per face in the response metadata, so this is auditable
   later rather than an invisible internal decision.

3. This roughly doubles inference cost for borderline-quality faces
   only (not all faces) — make sure this doesn't reintroduce the
   blocking-event-loop problem fixed in A-Commit 6; if restoration
   itself is also CPU-bound and synchronous, it's fine under the
   now-plain-`def` handler (FastAPI's threadpool covers it), but
   double-check rather than assuming.

4. Add a startup log line reporting whether the restoration model loaded
   successfully, matching the existing pattern in ner-service/main.py
   for its IndicNER model (`try/except` around the load, degrade
   gracefully to "restoration disabled, all faces processed as-is with
   quality gating only" if the model fails to load, rather than crashing
   the whole service over an optional enhancement).

If you don't have a good way to test this without real low-quality face
images available, don't fabricate a fake test — say so directly, and
note that this needs manual verification against real CCTV-quality
sample images before being trusted in production.

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `feat(face-recognition): add validated face restoration for borderline-quality detections`
```

---

## PART D — HACKATHON / GOVERNMENT-FACING FEATURES

### D-Commit 1 — Replace the mock ledger with a real, honestly-labeled hash-chain

```
Context: ledger-service/index.ts. Right now, `generateMockTxId()`
returns `'0x' + crypto.randomBytes(32).toString('hex')` — a random value
with no cryptographic relationship to anything else in the ledger. Each
row in `ledger_anchor` is independent; nothing chains one entry to the
next, so tampering with a historical row (directly in Postgres, by
anyone with DB access) is undetectable by the ledger itself. If this
system is ever pitched to a government buyer as providing tamper-evident
evidence integrity — which its own naming ("ledger", "anchor",
"WarrantAccess") already implies — this gap matters more than it looks,
and calling it a "mock blockchain" in code comments while the product
pitch implies otherwise is a credibility risk waiting to surface in due
diligence.

This commit does NOT add a real blockchain (that's a much bigger,
probably not-worth-it lift for what this actually needs) — it makes the
existing Postgres-based ledger genuinely tamper-evident using a
hash-chain, the same integrity primitive Git and real blockchains both
use, which is honest, buildable now, and actually verifiable.

1. Add a `previousHash` column to the `ledger_anchor` table (Prisma
   migration: `bunx prisma migrate dev --name add_ledger_hash_chain`,
   run from server/, since this table is defined in server's Prisma
   schema even though ledger-service accesses it via raw SQL).

2. In ledger-service/index.ts's POST /anchor-hash handler: before
   inserting the new row, fetch the most recent `ledger_anchor` row's own
   stored hash (order by anchoredAt DESC LIMIT 1); compute
   `chainedHash = sha256(previousRowHash + newEntryHash)` (Node's
   built-in `crypto.createHash('sha256')`, already imported in this
   file) instead of storing the raw incoming hash alone; store both the
   original `hash` (unchanged, for backward compatibility with anything
   already reading it) and the new `previousHash` (the prior row's
   chainedHash, or a well-known genesis value like
   `'0'.repeat(64)` for the very first row) and update `txId` generation
   to be deterministic from the chainedHash rather than pure
   `crypto.randomBytes` (so the "transaction ID" actually reflects the
   chain state, not just randomness) — check the WarrantAccess-granting
   endpoint too and decide whether it needs the same chaining treatment
   or whether chaining only the evidence-anchor table is sufficient for
   now; make an explicit decision and note your reasoning in a comment
   rather than silently doing only one.

3. Add a new endpoint, GET /verify-chain, that walks the entire
   `ledger_anchor` table in order, recomputing each row's expected
   chainedHash from its stored hash + the previous row's chainedHash,
   and reports the first row (if any) where the stored value doesn't
   match the recomputed one — this is the actual tamper-detection
   capability the chain exists to provide, and it should be a real,
   callable endpoint, not just an internal data structure nobody
   queries.

4. Update GET /tx-history to also surface whether the chain verifies
   cleanly up to each point (or add this as a separate lightweight
   status field), so a UI built later can show "chain intact" /
   "tampering detected at entry N" without needing to re-walk the whole
   chain itself.

5. Update any code comments or docs (check docs/ for any file describing
   the ledger/blockchain feature — likely referenced in gap-analysis or
   architecture docs) that currently use the word "blockchain" to
   accurately describe this as a cryptographic hash-chain instead —
   don't just leave the mismatch between what the code does and what the
   docs claim it does.

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `feat(ledger): replace mock transaction IDs with a real, verifiable hash-chain`
```

---

### D-Commit 2 — Cross-case person and pattern similarity search

```
Context: CrimeNet server. Every existing search (Pinecone narrative
search, face matching, Cypher generation) is deliberately scoped to a
single case — correct, since that's the RBAC boundary this whole system
is built around (see docs/vector-search-pinecone.md). But an existing
`crossCaseSearch` RBAC permission already exists (check
server/src/auth/rbac.policy.ts, and its existing usage in
nl-query.controller.ts's handleNlQuery via the `crossCase` request flag)
— this commit extends that existing, already-permission-gated concept
into a real feature: given a specific person, phone number, or vehicle
plate the investigator is looking at in one case, let them search across
every OTHER case they're individually cleared for, for matches.

1. Add a new endpoint, POST /api/cross-case-search, gated by
   `requirePermission('graph', 'crossCaseSearch')` (matching the
   existing permission-check pattern used for the `crossCase` flag on
   /api/nl-query — read that code path first for the exact convention).
   Accept `{ personId }` OR `{ phoneNumber }` OR `{ plateNumber }` (one
   of the three) plus the requesting investigator's own identity from
   the session.

2. For a personId search: fetch that person's face embeddings (if any)
   from server/src/vector-search/face-vector.service.ts and re-run
   `searchFacesScoped`, but instead of scoping to the investigator's
   current case+role+station the way `matchFace` normally does, scope it
   across every case the investigator has read access to (check
   rbac.policy.ts for how "every case this investigator can read" is
   already computed elsewhere in the codebase — likely already exists
   for some case-listing endpoint; reuse that logic rather than
   reimplementing case-access resolution from scratch).
   For a phoneNumber/plateNumber search: query Postgres directly (Phone/
   Vehicle + Ownership models) filtered to cases the investigator can
   read, rather than going through Pinecone/Neo4j for this simpler
   structured lookup.

3. Return results grouped by case, with each case's basic identifying
   info (case number, title — check the Case model for the right
   display fields) but explicitly WITHOUT full case details the
   investigator hasn't separately opened — this is a "here's a lead
   worth following up on, go request access to look closer" signal, not
   a way to read another case's full contents through the back door. Be
   careful here: the value of this feature is connecting investigators
   to leads across their own cleared caseload, not becoming a second,
   looser access path around the same RBAC wall the rest of the system
   enforces carefully elsewhere.

4. Add an audit log entry (`logAuditAction`, action: use the existing
   `GRAPH_QUERY` value from AuditAction, since this is a read-only
   cross-case query, not a write — do not reuse `NL_QUERY` since this
   isn't an LLM-driven query) for every cross-case search, including
   which cases the results touched, given how sensitive cross-case
   correlation capability is from an audit/oversight perspective.

5. Add tests covering: an investigator with crossCaseSearch permission
   gets results spanning multiple cases they're cleared for; an
   investigator without the permission gets a 403; results never include
   a case the investigator isn't cleared for even if that case contains
   a genuine match (this is the most important test — write it as an
   explicit negative-space assertion, not just a happy-path check).

Stage and commit all changes now with the message below before finishing
this task. Do not leave uncommitted changes.

Commit message: `feat(search): add cross-case person/phone/vehicle similarity search, scoped to investigator's own clearance`
```



/////////////////////////////////////////////////////////////////////////////////////////////////////////

# CrimeNet → production: Antigravity prompt set

38 prompts: 27 core (P00–P26), 3 insider-threat (X1–X3) and 8 UI (U1–U8). One prompt = one commit. Order matters: safe first, then working with real data, then smart, then polished and shippable. Use the Run order below, not the numeric order.

## How to use

1. Open the repo in Antigravity. Run prompts in the Run order below, each in a fresh agent conversation. Review the diff and the commit before starting the next one.
2. Every prompt opens with a CONTEXT recap and closes with a FINISH block. FINISH forces typecheck + tests, then exactly one `git add -A && git commit`. That is the "add and commit after every prompt" rule. Nothing to add by hand.
3. P00 creates `AGENTS.md`, `GEMINI.md` and `.agents/rules/00-crimenet.md` so the rules persist. Third-party guides say Antigravity's IDE reads GEMINI.md (highest priority, supports `@./file.md` imports) and, since v1.20.3 (5 Mar 2026), AGENTS.md; a newer guide says Antigravity 2.0 documents workspace rules under `.agents/rules/` [V, third-party]. The recap stays inside every prompt anyway, in case rules do not load.
4. Use your strongest model for P04, P10, P16, P17, P18, P19, X1, X2, X3 and U3. Smaller ones (P00–P03, P26, U8) are fine on a faster model.
5. Placeholder or invalid API keys are not bugs. Every prompt says so. Tests must run offline.
6. If an agent stops early, reply: "Continue the same task from the first unchecked item; do not restart; commit at the end."

## Evidence tags used inside prompts

- **[E]** reproduced by executing code in a sandbox (tsc, bun test, node scripts, python regex tests, package inspection)
- **[R]** confirmed by reading the code
- **[V]** confirmed by a web search in this session (sources in Appendix C)
- **[?]** not verified here (prior knowledge or inference); the agent must verify before acting

## Why this order

- The vector layer is dead today: Pinecone SDK 9 rejects the array calls that `@langchain/pinecone` 1.0.3 and your face code make [E]. Semantic search, RAG and face matching therefore return nothing until P07.
- The ledger and every warrant-gated route fail today (wrong table name, wrong enum values) [R]. Fixed in P10.
- Authorization holes (audit role can write cases, any inspector can read any case) are fixed before more features land (P04).
- InsightFace's pretrained models are non-commercial-research licensed; selling to a government needs a commercial licence or a different engine (P19).
- The Pinecone region page I read (docs.pinecone.io/troubleshooting/available-cloud-regions) lists serverless indexes on AWS us-east-1, us-west-2, eu-west-1, GCP us-central1 and Azure eastus2 only, so no India region [V; re-check before deciding]. Police data must not leave the boundary in a government deployment (P20).

- Insider threat gets its own track (X1–X3). The real cases behind it (huge search volumes, access that outlived a transfer, look-ups of a relative's case, "favour" plate checks) are exactly what a plain RBAC system misses; see "The insider question" below.
- The UI is nearly a clean slate (~3,000 lines outside shadcn, default zinc/sky theme, Google-Maps map, bare graph canvas, plain audit table). U1 lands early so every later screen inherits the design system; U2–U8 land after their backends exist.

## Run order

P00 → P01 → P02 → P03 → U1 → P04 → P05 → P06 → P07 → P08 → P09 → P10 → X1 → P11 → P12 → X2 → P13 → P14 → P15 → P16 → P17 → P18 → P19 → P20 → P21 → P22 → X3 → P23 → P24 → U2 → U3 → U4 → U5 → U6 → U7 → U8 → P25 → P26

The order is dependency-driven: U1 right after P03 so every screen inherits the design system; X1 after the ledger (P10); X2 after the document service (P12, needed for server-side rendering); X3 after P22; U2–U8 after the backends they visualise.

## Prompt index

| ID | Title | Commit message |
|---|---|---|
| P00 | Rules and file-size guard | `chore(repo): add AGENTS.md rules, file-size guard and CI wiring` |
| P01 | Boot and typecheck clean | `fix(build): green typecheck, env validation, prisma scripts, compose boots` |
| P02 | Repo hygiene and the 500-line rule | `chore(repo): split prisma schema, move dev scripts, remove junk, sync docs` |
| P03 | Verified bug pack | `fix(server): case PATCH defaults, FIR uniqueness, pagination, zone cache, real edges, client proxy` |
| P04 | Authorization v2 (least privilege + case-level access) | `feat(authz): action-aware RBAC, case assignments, break-glass, route registry tests` |
| P05 | Authentication hardening | `feat(auth): invite expiry, MFA, session policy, pluggable OIDC, perimeter hardening` |
| P06 | Audit v2 (complete, tamper-evident) | `feat(audit): synchronous hash-chained audit log, denied-request auditing, insider-threat v2, pino` |
| P07 | Vector layer rebuild | `fix(vector): SDK-9 vector store, no PII in vectors, reconciler, deletion API` |
| P08 | Evidence intake v2 | `feat(evidence): single atomic intake path with hashing, type sniffing, AV hook, dedupe, outbox` |
| P09 | Pipeline v2 (Inngest) | `refactor(pipeline): staged idempotent evidence pipeline with status log, anchoring first` |
| P10 | Ledger v2 (real tamper-evidence) and warrant workflow | `feat(ledger): signed sequenced hash chain, Merkle checkpoints, external anchoring adapters, warrant workflow` |
| P11 | Importers for real CDR, bank and UPI data | `feat(import): profile-based tabular importers with real dry-run, Indian formats, dedupe, bulk writes` |
| P12 | Document intelligence (OCR, tables, enhancement, SVG) | `feat(docs-service): layout-aware analysis, multilingual OCR, conservative enhancement, SVG sanitising` |
| P13 | NER v2 (rules + multilingual models + structured extraction) | `feat(ner): validated rule layer, GLiNER+IndicNER ensemble, offsets/confidence, FIR field parser` |
| P14 | Entity resolution v2 (non-destructive merge) | `feat(er): blocked fuzzy+phonetic+secondary-signal scoring, case-scoped candidates, reversible merge` |
| P15 | Graph model and analytics repair | `fix(graph): case-scoped model, constraints and indexes, outbox projector, GDS cypher projection, real analytics` |
| P16 | Agent tools, Cypher guard, durable approvals | `feat(agent): typed graph tools, AST-guarded text2cypher, entity grounding, Postgres checkpointer` |
| P17 | RAG v2 (routed hybrid retrieval, real CRAG, cited and verified answers) | `feat(rag): routed hybrid retrieval, RRF, rerank on question, per-chunk CRAG, cited grounded answers, eval harness` |
| P18 | Memory v2 (tiered, provenance-tagged, self-hosted) | `feat(memory): tiered thread/episodic/semantic/procedural memory with provenance, consolidation and erasure` |
| P19 | Face pipeline v2 (calibrated, licensed, reviewable) | `feat(face): swappable calibrated engines, quality gating, person-level matching, clustering, no bystander identities` |
| P20 | Data sovereignty and provider interfaces | `feat(platform): provider interfaces, pgvector backend, S3-compatible storage, egress control` |
| P21 | Investigator feature set I: CDR toolkit | `feat(cdr): common numbers, tower dump, IMEI/IMSI swap detection, location trail, follow-up and conference calls` |
| P22 | Investigator feature set II: money trail, court-ready export, sensitive-subject protection | `feat(case): money-trail tracer, BSA s.63 export package, victim/child identity protection, offence catalogue` |
| P23 | Frontend I: real workspace, no mock data | `feat(client): permission-aware case workspace, evidence upload, people, graph, map, ledger on real data` |
| P24 | Frontend II: viewers, review workflows, chat with citations, Hindi UI | `feat(client): evidence viewers, ER and face review, cited chat, CDR and money views, i18n (en/hi)` |
| P25 | Observability, retention, backups | `feat(ops): OpenTelemetry, metrics, retention and legal hold, erasure workflow, backup and restore drills` |
| P26 | Production packaging and compliance pack | `chore(release): production images, compose.prod with TLS and network isolation, CI with integration tests, compliance pack` |
| X1 | Need-to-know engine: originator control, blind hits, access requests | `feat(access): originator-controlled access requests, progressive disclosure, blind-hit search, policy-resolved approvers` |
| X2 | Leak deterrence: secure viewer, watermarks, tripwires, budgets | `feat(dlp): view-first secure viewer, dynamic and forensic watermarks, download budgets, tripwire records, network fencing` |
| X3 | Insider-risk engine, conflict-of-interest, access lifecycle, review queue | `feat(insider): risk scoring, conflict-of-interest matching, joiner-mover-leaver lifecycle, random review queue, silent watch and insider cases` |
| U1 | "Sentinel" design system and application shell | `feat(ui): Sentinel design system, dark-first theme, app shell with command bar, notifications and classification banner` |
| U2 | Role-aware command-center dashboards | `feat(ui): role-aware home dashboards on real data (inspector, supervisor, auditor, admin)` |
| U3 | Knowledge Graph Studio | `feat(ui): knowledge graph studio - typed nodes and edges, time slider, expand, paths, communities, explain, export` |
| U4 | Geospatial command map | `feat(ui): self-hosted MapLibre + deck.gl command map with hex risk, incidents, call trails, tower sectors, time playback` |
| U5 | Evidence Vault (gallery, viewer, custody, access requests) | `feat(ui): evidence vault with grid/list/timeline, secure viewer, custody timeline, integrity verification and access-request cart` |
| U6 | Security and Audit Center (with the approvals inbox) | `feat(ui): security and audit center - explorer, chain verification, alerts, user risk, approvals inbox, tripwires` |
| U7 | Cases workbench, Case 360, People 360, Case timeline | `feat(ui): cases workbench, case overview, people profiles and multi-source case timeline` |
| U8 | Polish, performance, accessibility and the demo path | `feat(ui): motion polish, designed error pages, a11y and performance budgets, visual regression suite, sandbox demo path` |


## The insider question: research → decisions

You asked two things: how to stop a fraudulent inspector passing evidence to a gang, and whether an inspector should see every case nationwide. Short answers, with what the research changed:

- **Honest limit.** A legitimate insider can photograph a screen; no software prevents that. The goal is a smaller blast radius, copies that identify the leaker, early detection, and control split between people who cannot collude easily.
- **No inspector should see everything.** Least privilege and separation of duties are the first practices in the SEI/CERT and CISA insider-threat guides [V]. Law-enforcement information sharing uses originator control (the originator decides onward dissemination) and hit confirmation (a hit must be confirmed with the originating agency before anyone acts on it; NCIC urgent = 10 minutes, routine = 1 hour) [V].
- **Real incidents to design against** [V]: a constable ran >20,000 searches over 16 months for an organised-crime group; a Dutch ex-officer ran >28,000 searches over 4 years because his access was never revoked after a transfer; a Met officer looked up his cousin's laundering probe; a US officer ran a plate on a text request. Volume, lingering access, relatives and favour look-ups.

| Your idea | Verdict | What the prompts build |
|---|---|---|
| Inspector downloads only files they uploaded | Keep the intent, tighten it | Own-upload downloads are still watermarked, budgeted and audited; SENSITIVE/RESTRICTED need approval; everything else is view-first in a secure viewer (X2) |
| Others' files need a request to the originating station; several files per request | Keep | Multi-file requests with per-item decisions, SLAs, escalation and break-glass (X1); matches originator control and hit confirmation |
| "An active inspector at that station approves" | Change: weakest link (a friend, or the rogue himself) | Approvers are resolved by policy: case owner/co-investigators or the originating station's SUPERVISOR set; requester and reporting chain excluded; two approvers for RESTRICTED, SENSITIVE downloads and alerted requesters; MFA step-up; approval-quality analytics (X1, X3) |
| (second problem, no suggestion) | New | Disclosure ladder L0 blind hit → L1 identity metadata → L2 view → L3 download; no free-floating search (every search needs an assigned case or a supervisor-visible preliminary inquiry); daily budgets (X1) |
| Not on your list, but the incidents demand it | Added | Revocation on transfer, conflict-of-interest matching, random review queue, tripwire records, dynamic + forensic watermarks, silent watch, insider case workflow (X2, X3) |

Design risks the research flagged: approval fatigue turns approvals into rubber stamps unless routine cases are risk-tiered and approvals are measured [V]; break-glass must be predefined, time-boxed and reviewed, never left standing [V]; absolute originator control ("ORCON creep") can block oversight, so the audit cell keeps an independent path [V]; invisible watermarks can be removed by regeneration attacks, so they are evidence for an investigation, never proof [V]; notifying only a case owner would tip off a corrupt owner, so notices go to a group [design choice]; seeding decoy (tripwire) records and matching declared relatives by HMAC are my design choices and need counsel's sign-off [?].


## Shared blocks (already pasted inside each prompt)

CONTEXT (verbatim in every prompt from P01 on):

```
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.
```

FINISH (verbatim in every prompt from P01 on):

```
FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "<message above>". Do not push. Do not start the next prompt.
```

---

## P00 — Rules and file-size guard

Commit: `chore(repo): add AGENTS.md rules, file-size guard and CI wiring`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Max 500 lines per source file. No mock/demo/dummy data in runtime code. Invalid/placeholder API keys are not bugs.

TASK P00: create the persistent rules and the file-size guard. Do not change application behaviour.

1. Create /AGENTS.md at the repo root with these sections:
   a. Stack and versions (read the package.json files and list the real versions).
   b. Conventions: ESM imports end in .js; use `import type` for types (verbatimModuleSyntax is on); Prisma client and enums come from server/src/generated/prisma/client.js (not @prisma/client); Express 5 async handlers via asyncHandler; errors via AppError factories, whose signature is (statusCode, message) - never pass a message first; responses via AppResponse; validation via Zod 4; config only through server/src/env.ts; structured logging via pino once P06 lands (never log user data with console.*).
   c. Known traps (each was reproduced):
      - Zod 4: z.coerce.boolean() turns the string "false" into true -> use z.stringbool(). .partial() re-applies .default() values, so PATCH bodies silently reset fields (case status -> OPEN) -> build update schemas from a base object without defaults. z.string().cuid() is deprecated (use z.cuid()).
      - Pinecone SDK 9.x: index.upsert({ records }), index.fetch({ ids }), index.deleteMany({ ids }). Passing arrays throws PineconeArgumentError. @langchain/pinecone 1.0.x targets SDK 5 and breaks on 9: do not use PineconeStore.
      - LangChain PromptTemplate.fromTemplate treats {x} as a variable. Never interpolate user or document text into the template string; pass it as an input variable.
      - Express 5: req.body may be undefined; req.query values may be arrays.
      - Neo4j GDS: gds.graph.project.cypher is deprecated (use the Cypher-projection aggregation gds.graph.project); gds.linkprediction.*.stream procedures do not exist. Neo4j Community has no RBAC: case scoping must be enforced in our code.
      - Inngest: code outside step.run re-executes on every replay; step outputs are size-limited -> persist big payloads in Postgres/object storage and pass ids.
      - Python services read the header x-internal-service-key (FastAPI converts x_internal_service_key). Send exactly X-Internal-Service-Key.
      - InsightFace pretrained models (buffalo_l etc.) are licensed for non-commercial research only; the face engine must stay swappable.
   d. Security invariants: deny by default; the case for an authorization decision is derived from the TARGET resource, never from a client-supplied caseId; no raw text/PII in vector metadata or logs; LLM output is never executed as free-form Cypher/SQL; graph writes need human approval and go to Postgres first; every read/write of case data is audited; no secrets in the repo; timestamps stored in UTC and displayed in IST.
   e. Commit protocol: one conventional commit per task; typecheck + tests green first; never push.
   f. Definition of done checklist.
2. Create /GEMINI.md containing `@./AGENTS.md` (GEMINI.md supports @-imports per third-party guides) plus one line saying AGENTS.md is the source of truth. Also create .agents/rules/00-crimenet.md with a condensed copy of sections b-e for Antigravity versions that read workspace rules from that folder.
3. Create server/scripts/check-file-size.ts and the package.json script `check:size`. It walks `git ls-files` for .ts .tsx .py .prisma and exits 1 when a file exceeds 500 lines, except entries in server/scripts/size-allowlist.json (path, reason, expires-at-prompt). Seed the allowlist with: server/prisma/schema.prisma (until P02), server/scripts/import-folder-dataset.ts (until P02), client/components/ui/sidebar.tsx (vendored shadcn, permanent). Skip generated folders (src/generated), migrations, lockfiles and openapi.json.
4. Unit-test the script with temp files over and under the limit and an allowlisted file.
5. Add `bun run check:size` as the first step of the server job in .github/workflows/ci.yml.

FINISH: (P00 has no typecheck gate) run `cd server && bun test scripts` and `bun run check:size`; then commit exactly once: git add -A && git commit -m "chore(repo): add AGENTS.md rules, file-size guard and CI wiring". Do not push. Do not start the next prompt.
~~~

---

## P01 — Boot and typecheck clean

Commit: `fix(build): green typecheck, env validation, prisma scripts, compose boots`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P01: make the repo boot and typecheck clean. Evidence: `tsc --noEmit` reports 148 errors [E]; CI's typecheck step therefore fails today.

A. Fix every TypeScript error properly (no `any` casts, no @ts-ignore). Runtime-relevant ones:
 - server/src/inngest/index.ts imports `downloadFile` from lib/r2, which does not exist (the export is downloadFromR2) -> CDR and bank-statement ingestion crashes [E]. Import downloadFromR2 statically; keep step outputs serialisable.
 - services/cdr-import.service.ts filters Person with `cases: {some}`; the relation is `caseLinks` [E]. Fix include/where.
 - services/face-processing.service.ts uses `include: { persons: true }` on Case; the relation is `personLinks` [E].
 - controllers/nl-query.controller.ts: AppError.unauthorized('msg') passes a string as statusCode at 3 sites (Express then throws) [E]; EvidenceFile.create uses fields that do not exist (policeStationId, fileName, fileType, fileSize, status) and omits required sourceType/sha256Hash [E]; importCdrFile/importTransactionFile are called with 5 args but accept 4 [E], so the dry-run flag is silently ignored and CSVs are imported BEFORE the inspector approves. Add `options: { dryRun?: boolean }` to both importers: dryRun parses and validates, returns the summary, writes nothing. Add the missing ImportCsv branch to graph-write-executor (`executeGraphWriteProposal` currently throws "Unknown proposal type" for it): on approval it runs the real import. For now build the chat attachment's EvidenceFile through evidence-file.repository (compute sha256, derive sourceType); P08 replaces this path.
 - lib/pinecone.ts, scripts/reindex-hybrid.ts, vector-search/pinecone-client.service.ts: use SDK 9 shapes (`upsert({records})`, `fetch({ids})`, correct narrowing of sparse embeddings). P07 restructures the vector layer; here only make it compile and correct.
 - csv.parser.ts (type-only imports), entity-resolution.service.ts and process-source.service.ts (implicit any), cypher-generator.service.ts and extract-structured-fields.ts (possibly undefined), security/anomaly-insider-threat.service.ts (AuditAction must come from the generated client), and every test file (noUncheckedIndexedAccess).
B. Config: in server/src/env.ts replace every z.coerce.boolean() with z.stringbool() [E: "false" currently parses to true, so copying .env.example enables hybrid search and every semantic search throws]. Add INTERNAL_SERVICE_KEY (>= 32 chars), LEDGER_SERVICE_URL, INNGEST_BASE_URL / INNGEST_EVENT_KEY / INNGEST_SIGNING_KEY / INNGEST_DEV, DB_POOL_MAX, DB_SSL. When NODE_ENV=production reject placeholder secrets ("password", "dev-...", "abc", "changeme") and require the INNGEST keys. Add scripts/gen-env-example.ts that generates server/.env.example from the Zod schema (single source of truth) and a test that fails when .env.example lacks a key (today INTERNAL_SERVICE_KEY is missing [R]).
C. lib/db.ts: read env only via env.ts; configure the pg Pool (max, idle timeout, ssl). app.ts: graceful shutdown on SIGTERM/SIGINT (stop listening, drain, close Prisma and Neo4j). Replace the hard-coded http://127.0.0.1:3002 in ledger.routes.ts and ledger-client.service.ts with env.LEDGER_SERVICE_URL.
D. Prisma: add `prisma` to devDependencies; rename prisma7.config.ts to prisma.config.ts if the CLI needs it; add scripts db:generate, db:migrate:deploy, graph:constraints (runs src/graph/schema/apply-constraints.ts). Delete scripts/seed-invited-users.ts (it sets a non-existent `expiresAt` and uses demo @crimenet.demo emails; P05 adds a real bootstrap-admin).
E. docker-compose.yml: the server command becomes `bunx prisma generate && bunx prisma migrate deploy && bun run graph:constraints && bun run dev`. The inngest service has no command; give it `inngest dev -u http://server:4000/api/inngest --no-discovery` and give the server INNGEST_BASE_URL=http://inngest-dev-server:8288 [?: verify against Inngest self-hosting docs]. Pass LEDGER_SERVICE_URL. Stop publishing internal ports (5432, 7687, 8000-8002, 3002) to the host except under a `dev-ports` profile. Replace hard-coded secrets with ${VAR:?required}.
F. Offline tests: add server/test/setup.ts (bunfig preload) that replaces globalThis.fetch with a stub throwing on any non-localhost URL; inject fakes for mem0ai and OpenAI wherever tests currently reach the network. Fix the 4 tests that fail today (2 in query-graph.service.test.ts, 2 in extract-image-text.test.ts) by fixing code or mocks, never by deleting assertions.

Acceptance: `bun run typecheck` = 0 errors; `bun test` green offline; a test proves RAG_HYBRID_SEARCH_ENABLED=false parses to false; `docker compose config` is valid.

FINISH: 1) cd server && bun run typecheck && bun test. 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "fix(build): green typecheck, env validation, prisma scripts, compose boots". Do not push. Do not start the next prompt.
~~~

---

## P02 — Repo hygiene and the 500-line rule

Commit: `chore(repo): split prisma schema, move dev scripts, remove junk, sync docs`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P02: repo hygiene and the 500-line rule. No behaviour change.

1. Split server/prisma/schema.prisma (814 lines) into prisma/schema/*.prisma by domain (base [generator + datasource], auth, org, case, entities, edges, evidence, resolution, vectors, geo, ledger, audit) using Prisma's multi-file schema; point prisma.config.ts at the folder; verify `prisma generate` works and that `prisma migrate diff` from the migration history to the new schema shows no changes (do not touch migrations).
2. Move dev-only code out of runtime paths: scripts/import-folder-dataset.ts (571 lines), seed-graph.ts, generate-synthetic-data.ts and data/synthetic-generators/* -> server/scripts/dev/...; split import-folder-dataset into modules < 500 lines; add scripts/dev/README.md ("dev only; never in production images"). Add a test (or eslint no-restricted-imports) proving nothing under server/src imports scripts/dev or @faker-js/faker. Remove both files from the size allowlist.
3. Delete junk: root fix.js.done, server/test-summary.js, server/index.ts (hello world), the duplicate root openapi.json (keep server's generated spec plus a script that regenerates client types), client/package-lock.json (bun.lock is canonical), tracked __pycache__/*.pyc, client/.example (merge into client/.env.example), boilerplate server/README.md (write a real one). Fix .gitignore files (node_modules, .env*, .next, dist, __pycache__, *.pyc, coverage).
4. Duplicate agent-skill trees: server/ and client/ each hold .agents, .claude, .cursor, .devin, .windsurf skill folders (~380 markdown files, mostly duplicates of Prisma/Pinecone skills). Keep one copy under repo-root .agents/skills and delete the other four trees; update skills-lock.json.
5. Split server/src/nl-query/query-graph.service.ts (479 lines) into nl-query/graph/{state,prompts,nodes,workflow}.ts with no behaviour change and stable exports; keep its tests green.
6. Docs truth: replace docs/gap-analysis-v5.md (stale: says analytics and geospatial do not exist) with docs/STATUS.md stating per module what really exists today (the ledger is a same-database hash chain; MemorySaver is in-memory; face vectors are not written under SDK 9 until P07; etc.). Add docs/ARCHITECTURE.md with a mermaid diagram of the real data flow. Fix docs/vector-search-pinecone.md (namespace is `case:{caseId}`; dimension follows the embedding model, 1536 for text-embedding-3-small, not 768).

Acceptance: `bun run check:size` passes with only the vendored shadcn sidebar allowlisted; typecheck and tests green; `git ls-files | wc -l` drops by more than 300.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "chore(repo): split prisma schema, move dev scripts, remove junk, sync docs". Do not push. Do not start the next prompt.
~~~

---

## P03 — Verified bug pack

Commit: `fix(server): case PATCH defaults, FIR uniqueness, pagination, zone cache, real edges, client proxy`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P03: fix the verified small bugs. For every item write the failing test first.

1. Case PATCH resets status: updateCaseBodySchema = createCaseBodySchema.partial() re-applies .default('OPEN') under Zod 4 [E]. Define a base object without defaults; create = base.extend(defaults); update = base.partial(). Audit every *.validation.ts for the same pattern. Also validate latitude -90..90, longitude -180..180, narrative <= 200k chars, trimmed firNumber.
2. FIR numbers repeat across stations and years but Case.firNumber is @unique globally [R]. Migration: drop it; add firYear Int and @@unique([policeStationId, firNumber, firYear]); add Case.occurredAt (offence time) and Case.registeredAt; createdAt stays system time.
3. Pagination and input validation: a shared parsePagination(query) (page >= 1, pageSize 1..100, default 20) used by cases, police-stations and audit; zod-validate query params on audit, map (windowDays 1..365, band enum, offenseType length), semantic search (query <= 500 chars), graph (topK). Bad input returns 400, never 500 (arrays, NaN, unknown enum such as entity-resolution ?status=garbage).
4. express.json({ limit: '1mb' }); every reader of req.body must tolerate undefined (Express 5).
5. graph.controller getEdges fabricates reliability ("mock reliability scenario for demo purposes", historicalAccuracy 0.8, corroboration 0/3) and returns only 50 call records [R]. Return real CallRecord and Transaction edges with their stored reliability/confidenceScore, cursor-paginated. Delete the mojibake comment lines.
6. CrimeZoneScore duplicates: upsert uses offenseType '' in `where` but null in `create`, so every 6-hour cron inserts new aggregate rows [R]. Migration: dedupe existing rows and add a non-null offenseKey (or NULLS NOT DISTINCT unique index if the Postgres image supports it) and rewrite the upsert with ON CONFLICT. Score by Case.occurredAt, not createdAt. Add a jurisdiction filter parameter.
7. Remove debug dumps of full graph state (query-graph: 'GET_STATE returned', 'resumeChatQuery snapshot') and any log that prints questions, Cypher with parameters or entity names.
8. Error handler: map Prisma P2002 -> 409, P2025 -> 404, P2003 -> 409; never leak internal messages on 500; include requestId in the error body.
9. health.routes: close Neo4j sessions in finally; add /readyz that really checks Postgres, Neo4j, object store, vector store and Inngest; /healthz stays cheap.
10. Client wiring: next.config.ts only rewrites /api/auth, /api/evidence and /api/invited-users, so fetches to /api/cases, /api/graph, /api/map, /api/nl-query, /api/audit, /api/ledger and /api/entity-resolution never reach the backend [R]. Replace with one rewrite `/api/:path*` -> ${BACKEND_URL}/api/:path*; delete the unused NEXT_PUBLIC_API_BASE_URL / NEXT_PUBLIC_API_URL variants; document a single BACKEND_URL.

Acceptance: each fix has a regression test; typecheck and tests green.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "fix(server): case PATCH defaults, FIR uniqueness, pagination, zone cache, real edges, client proxy". Do not push. Do not start the next prompt.
~~~

---

## P04 — Authorization v2 (least privilege + case-level access)

Commit: `feat(authz): action-aware RBAC, case assignments, break-glass, route registry tests`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P04: authorization v2. Evidence:
- requirePermission(resource, action) ignores `action`; AUDIT_LOGGER holds `case`, so it passes requirePermission('case','write') and can create, patch and delete cases and upload evidence [R].
- Evidence upload, semantic search, NL query, chat, entity-resolution and every /api/graph/:caseId/* route accept any caseId with no station or assignment check [R]. The "Pinecone namespace is a hard RBAC wall" claim only holds if the server checks access first.
- The warrant gate reads caseId from the client's body/query, not from the resource being touched; listCandidates then returns every candidate system-wide anyway [R].
- /api/ledger/* is requireAuth only [R]. Resuming an approval never checks the thread belongs to the caller [R]. INSPECTOR lacks `crossCaseSearch`, so the feature built for inspectors returns 403 for them [R]. `req.body.caseId` on a GET throws under Express 5 [?].
- ADMIN and AUDIT_LOGGER can read all case content, which violates separation of duties [R].

Design:
1. Roles (Prisma enum + migration): INSPECTOR (investigating officer), SUPERVISOR (DySP/SP: assign officers, approve warrants/exports/unmasking), ANALYST (read-only analytics on granted cases), FORENSIC_EXPERT (read evidence, verify hashes, sign the expert certificate), ADMIN (users/stations/config only; NO case content unless env ADMIN_CASE_ACCESS=true), AUDIT_LOGGER (audit log + security alerts + case metadata counts; never case content).
2. Permission matrix in server/src/auth/policy/ (several files < 300 lines): resources x actions - case:{read,create,update,archive,assign,export,exportSensitive}; evidence:{read,upload,download,verify}; graph:{read,proposeWrite,approveWrite}; entityResolution:{read,decide,unmerge}; face:{search,decide}; warrant:{request,approve,revoke}; audit:{read,verify}; user:{invite,revoke,changeRole}; station:{manage}; memory:{readOwn,eraseOwn}; system:{config}. Each grant has a scope: own | station | district | all. The same policy is served by GET /api/me/permissions (the client stops duplicating it).
3. Case access (migration): Case.classification (ROUTINE | SENSITIVE | RESTRICTED); CaseAssignment(caseId, userId, role OWNER | CO_INVESTIGATOR | VIEWER, grantedById, expiresAt, revokedAt); BreakGlassGrant(userId, caseId, reason, expiresAt <= 4h, notifiedSupervisorId) that always audits and alerts. resolveCaseAccess(user, caseId, action) -> {allowed, via: assignment | supervisor-scope | analyst-grant | break-glass, reason}. INSPECTORs see only assigned cases; SUPERVISORs see their scope; RESTRICTED cases need explicit assignment even for supervisors.
4. Middleware: requirePermission(resource, action, { case: resolver }) where resolvers derive the case from the TARGET (evidence id, face-embedding id, ER candidate id, chat thread id, warrant id, or the case id in the path). Never trust a body/query caseId when a resource id is present. Repository helper caseScope(user) for list endpoints (cases, people, candidates, semantic search, map aggregates by jurisdiction).
5. Route hygiene: no hard delete of cases; replace DELETE /api/cases/:id with POST /api/cases/:id/archive (reason required; blocked when legalHold). Protect /api/ledger/* with audit:verify or case-scoped evidence:verify. Thread resume requires thread.userId == caller and re-checks case access. The warrant gate becomes requireWarrant(resource) applied to specific routes (not inside requirePermission).
6. Route registry: a helper that lists every mounted Express route; a test fails when any route lacks requireAuth or a declared permission tag. An authorization-matrix test iterates roles x routes with stub sessions and asserts 401/403/200 from the policy; write the generated matrix to docs/rbac-matrix.md.
7. Update docs/rbac-policy.md to the real behaviour; invites require a station for INSPECTOR and SUPERVISOR.

Acceptance: AUDIT_LOGGER cannot mutate anything; an INSPECTOR cannot read or write an unassigned case through evidence, graph, semantic search, NL query, ER, faces or export (tests for each); the matrix test is green.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(authz): action-aware RBAC, case assignments, break-glass, route registry tests". Do not push. Do not start the next prompt.
~~~

---

## P05 — Authentication hardening

Commit: `feat(auth): invite expiry, MFA, session policy, pluggable OIDC, perimeter hardening`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P05: authentication hardening. Evidence:
- InvitedUser has no expiresAt although docs promise one; the invite hook reads PENDING then updates non-atomically (double-use race) and does not lowercase emails [R].
- Single factor only (Google OAuth); LOGIN is never audited [R].
- No security headers, no global rate limit (only /api/auth and uploads), no `trust proxy`, so req.ip is the proxy address [R]. The Inngest serve endpoint does not require a signing key [R].
- Enhancement calls send the header INTERNAL_SERVICE_KEY while FastAPI requires x-internal-service-key, so they get 422 and the OCR/enhancement fallback silently never runs [R]. document-enhancement-service defaults to a known dev key [R].
- Verified OK: Better Auth's Google provider already enforces the `hd` claim (checked in node_modules). Keep it.

Build:
1. Invites: add expiresAt (default INVITE_TTL_HOURS=72), lowercase/trim emails, optional ALLOWED_EMAIL_DOMAINS, atomic consume inside a transaction (updateMany where status=PENDING and expiresAt>now, require count===1), revoke and resend endpoints, audit events for invite/activation/role change/revoke. On every sign-in (not only the first) re-sync role and policeStationId from the authoritative user row and reject banned or revoked users.
2. Second factor: enable Better Auth twoFactor (TOTP + backup codes) and @better-auth/passkey (WebAuthn). With REQUIRE_MFA=true (default in production) a middleware returns 403 MFA_REQUIRED for every /api route except auth and /api/me until the session is MFA-verified. Step-up (re-verify within 10 minutes) for warrant approval, exports, unmasking, role changes and break-glass.
3. Sessions: absolute lifetime SESSION_MAX_HOURS (default 12); idle timeout SESSION_IDLE_MINUTES (default 30, enforced from session.updatedAt); max 2 concurrent sessions; list/revoke own sessions; revoke-all for admins; cookies Secure + HttpOnly + SameSite=Lax; audit LOGIN, LOGOUT, LOGIN_FAILED.
4. Pluggable IdP: keep Google optional; add a generic OIDC provider (Better Auth genericOAuth) configured by OIDC_ISSUER / OIDC_CLIENT_ID / OIDC_CLIENT_SECRET / OIDC_SCOPES so a department can use Keycloak or a government SSO. AUTH_PROVIDERS=google,oidc.
5. Bootstrap: scripts/bootstrap-admin.ts reads BOOTSTRAP_ADMIN_EMAIL and creates the first ADMIN invite idempotently, printing the activation steps. No demo emails anywhere.
6. Perimeter: helmet (CSP, HSTS, nosniff), CORS allowlist from env, `trust proxy` from TRUST_PROXY, a global limiter per user and IP (rate-limiter-flexible) with stricter buckets for LLM, face and export endpoints, lockout after N failed logins, Origin / Sec-Fetch-Site validation on unsafe methods for cookie sessions, and /api/inngest requiring signature verification (INNGEST_SIGNING_KEY) in production.
7. Service-to-service: one helper serviceHeaders() that sends X-Internal-Service-Key; every Python service fails closed when its key env is missing and compares with hmac.compare_digest; remove the default dev key; ledger-service uses crypto.timingSafeEqual. Add a pytest contract test per Python service (FastAPI TestClient): 401 without the header, 200 with it.

Acceptance: tests for the invite race and expiry, the MFA gate, idle timeout and header names; typecheck, tests and pytest green.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(auth): invite expiry, MFA, session policy, pluggable OIDC, perimeter hardening". Do not push. Do not start the next prompt.
~~~

---

## P06 — Audit v2 (complete, tamper-evident)

Commit: `feat(audit): synchronous hash-chained audit log, denied-request auditing, insider-threat v2, pino`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P06: audit v2. Evidence:
- logAuditAction is fire-and-forget, so a failed write silently loses the record [R]. Only NL query, cross-case search, graph writes and reading the audit log are audited; case CRUD, uploads, face/ER decisions, exports, semantic search, graph reads, logins and denied requests are not [R]. Resume-approval audit stores resourceId 'unknown' [R].
- Insider-threat alerts are written as action READ / resourceType 'insider-threat-alert' and never surfaced; updateUserBaseline is never called, so the z-score path is dead; the faceMatch cold-start rule matches a resourceType that is never written [R].
- Nothing enforces append-only; userId is required, so system actions cannot be recorded [R].

Build:
1. Schema/migration: extend AuditLog with seq (bigserial), actorType (USER | SYSTEM | SERVICE), userId nullable, outcome (SUCCESS | DENIED | ERROR), requestId, sessionId, userAgent, caseId, purpose (justification text), before/after (redacted Json), prevHash, entryHash. Extend AuditAction (LOGIN, LOGOUT, LOGIN_FAILED, MFA_*, CASE_*, EVIDENCE_*, FACE_*, ER_*, GRAPH_*, RAG_QUERY, SEARCH, EXPORT, WARRANT_*, BREAK_GLASS, USER_*, PERMISSION_DENIED). New table SecurityAlert(id, userId, kind, severity, evidence Json, status OPEN | ACK | CLOSED, createdAt, ackById).
2. Append-only and chain: a Postgres function audit_append(...) takes pg_advisory_xact_lock, reads the last entryHash, computes entryHash = sha256(canonicalJson(entry) || prevHash) and inserts. Triggers reject UPDATE, DELETE and TRUNCATE on audit_log. The migration and docs create a dedicated DB role for the app with INSERT/SELECT only on audit tables.
3. API: audit.record(ctx, event) is awaited for sensitive actions inside the request and FAILS CLOSED (if the audit insert fails, the mutation fails); low-risk reads go through the outbox. Express middleware auditContext (requestId via crypto.randomUUID, echo X-Request-Id, session/IP/UA) and a route-level withAudit(action, targetResolver) applied to EVERY route through the P04 route registry; a test fails when a route has no audit tag. RBAC denials and validation failures are audited as DENIED / ERROR.
4. Verification: GET /api/audit/verify?fromSeq&toSeq (permission audit:verify) and a CLI script; a nightly Inngest job verifies the chain and stores a checkpoint hash (P10 anchors it externally).
5. Insider-threat v2: an Inngest cron every 5 minutes computes per-user features from the audit log (actions/hour, distinct cases touched, break-glass use, face searches/hour, bulk exports, off-hours activity, repeated denials) against robust baselines (median/MAD over 30 days) plus hard rules; writes SecurityAlert rows; delivers via config (ALERT_WEBHOOK_URL, syslog/CEF JSON). Delete dead code (updateUserBaseline, UserActivityBaseline) or wire it.
6. Logging: adopt pino (JSON, PII-key redaction, requestId) and replace console.* in src. Store both UTC and local (IST) time. AUDIT_RETENTION_DAYS (default 730, minimum 365): the retention job never deletes younger rows.

Acceptance: tests - mutating a row breaks verify; concurrent inserts keep one linear chain; a denied request is audited; a mutation fails when the audit write fails; an alert is raised for burst behaviour.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(audit): synchronous hash-chained audit log, denied-request auditing, insider-threat v2, pino". Do not push. Do not start the next prompt.
~~~

---

## P07 — Vector layer rebuild

Commit: `fix(vector): SDK-9 vector store, no PII in vectors, reconciler, deletion API`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P07: rebuild the vector layer. Evidence [E: reproduced with the installed packages]:
- Pinecone SDK 9.0.0 requires upsert({records}) and fetch({ids}). index.upsert([...]) throws PineconeArgumentError. @langchain/pinecone 1.0.3 (peer SDK ^5) calls namespace.upsert(chunk) with an array, so PineconeStore.addDocuments throws under SDK 9: no narrative vector is ever written. Face vectors fail the same way (`upsert([...] as any)` hid it).
- Consequence: semantic search, RAG and face matching return nothing today.
- Also [R]: full chunk text and extracted entities are stored in Pinecone metadata (PII in a third-party SaaS); rerank scores against the HyDE document instead of the question; docs say 768 dimensions but code embeds 1536; reindex-hybrid.ts and getHybridVectorStore cannot run.

Build server/src/vector/ (no file > 400 lines):
1. vector-store.ts: interface VectorStore { upsert(ns, records), query(ns, {vector, sparse?, topK, filter}), fetch(ns, ids), delete(ns, ids), stats(ns) } with a strict metadata whitelist type {caseId, evidenceFileId, chunkId, page, chunkIndex, classification, embeddingModel}. NO text, names, numbers or entities in vector metadata.
2. pinecone.store.ts: SDK-9 implementation (records / ids shapes), batches of 100, exponential backoff on 429/5xx, deterministic ids (uuid v5 of evidenceFileId + chunkIndex + contentHash), namespace `case:{caseId}` for narratives and `faces:{engine}:{version}` for faces.
3. embedding.provider.ts: interface EmbeddingProvider { model, dim, embed(texts[]) } with an OpenAI implementation driven by EMBEDDING_MODEL and EMBEDDING_DIM (P20 adds base-URL support); batching, token-limit splitting, cache by contentHash.
4. Remove @langchain/pinecone and every PineconeStore import. Result text is hydrated from Postgres CaseNarrativeEmbedding.textSnippet by chunk id AFTER the caller passes the case-access check. Add CaseNarrativeEmbedding columns: chunkIndex, page, contentHash, embeddingModel, embeddingDim, startOffset, endOffset, sectionPath.
5. scripts/provision-vector-indexes.ts creates the narrative index (cosine, dimension from env), the faces index (dimension from the face engine) and the optional hybrid index (dotproduct). Fix scripts/reindex-hybrid.ts for SDK 9. Document that Pinecone's published serverless-region page lists no India region [V: docs.pinecone.io/troubleshooting/available-cloud-regions; re-check] and point to P20 for the on-prem pgvector backend.
6. Reconciler: an Inngest cron every 5 minutes finds rows with pineconeSyncedAt null older than 10 minutes (narrative and face), re-embeds and upserts them, raising an alert after 3 failures. Deletion API deleteEvidenceVectors(evidenceFileId) / deleteCaseVectors(caseId) using stored chunk ids (P25's erasure flow uses it).
7. narrative-vector.service.ts: rerank uses the ORIGINAL question (accept {retrievalQuery, rerankQuery}); fix the hybrid path; RAG_RERANK_* stay optional.
8. Tests with a fake Pinecone index that enforces SDK-9 argument validation (assert `records` / `ids` keys) plus a contract test that fails if anyone passes an array.

Acceptance: typecheck and tests green; grep shows no @langchain/pinecone usage; a unit test proves vector metadata never contains a `text` key.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "fix(vector): SDK-9 vector store, no PII in vectors, reconciler, deletion API". Do not push. Do not start the next prompt.
~~~

---

## P08 — Evidence intake v2

Commit: `feat(evidence): single atomic intake path with hashing, type sniffing, AV hook, dedupe, outbox`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P08: one safe, atomic evidence intake. Evidence:
- Upload validates only the client-declared MIME type; the registry's magic-byte detection is dead code because mimeType is always passed [R]. The whole file is buffered in memory (multer.memoryStorage, 50 MB x concurrency) [R].
- R2 upload happens before the DB row and inngest.send after it, so failures leave orphans or a stored file that never processes [R]. The chat attachment path is a second, divergent implementation (different key format, no sha256, never enqueued) [R].
- No AV scan, no duplicate detection. The UI upload omits the required sourceType and sends several `file` fields to multer.single [R]. EvidenceFile has no status/filename/size/mime columns although code uses them [E].

Build:
1. Migration: EvidenceFile gets originalFileName (sanitised), declaredMimeType, detectedMimeType, sizeBytes, sha256Hash NOT NULL with @@unique([caseId, sha256Hash]), sha512Hash, processingStatus (UPLOADED | SCANNING | QUEUED | PROCESSING | COMPLETED | FAILED | NEEDS_REVIEW | QUARANTINED), processingError, scanStatus / scanEngine / scanVersion, origin (UPLOAD | CHAT | BULK), sourceType nullable + suggestedSourceType, classification, uploadedAt. New tables EvidenceArtifact(id, evidenceFileId, kind, storageKey, sha256, tool, toolVersion, params Json, createdAt) and OutboxEvent(id, topic, payload Json, status, attempts, availableAt, sentAt).
2. server/src/evidence/evidence-intake.service.ts ingest({user, caseId, stream, fileName, declaredMime, origin, sourceType?}) used by REST upload, chat attachments and bulk import: assertCaseAccess (P04) -> stream to a multipart upload while hashing SHA-256 and SHA-512 without buffering -> detect the real type from magic bytes (file-type) and reject when it contradicts the declaration -> allowlist pdf, docx, doc, xlsx, xls, csv, txt, jpeg, png, webp, tiff, heic, svg (svg is sanitised in P12 and never served inline) -> optional ClamAV scan through clamd (CLAMAV_HOST; infected => QUARANTINED + alert) -> dedupe by (caseId, sha256) returning the existing record and auditing it -> store under cases/{caseId}/evidence/{id}/original with server-side encryption -> in ONE Postgres transaction insert EvidenceFile + OutboxEvent(evidence.received) -> an outbox relay (Inngest function or 2 s poller) emits source/created with retry. Ledger anchoring of the original hash is wired in P09/P10.
3. API: POST /api/cases/:caseId/evidence (multipart, files[] up to 20) returns 202 with per-file status; GET /api/cases/:caseId/evidence (cursor pagination, filters); GET /api/evidence/:id (metadata + stage timeline); GET /api/evidence/:id/download and /preview (short-lived presigned URL, audited EVIDENCE_DOWNLOAD / EVIDENCE_VIEW, with masking hooks for P22; X1 grants and the X2 secure viewer supersede this later); POST /api/evidence/:id/verify (recompute the hash and compare with the stored value and, once P10 lands, the ledger). No delete endpoint (archive only).
4. sourceType auto-suggestion (CDR vs bank statement vs FIR vs photo) by header/content sniffing is only a suggestion; the officer confirms it in the UI. Unconfirmed files stay UNCLASSIFIED and are not imported into structured tables.
5. Chat attachments call ingest with origin CHAT; delete the duplicate code in nl-query.controller.ts and keep that controller under 150 lines.
6. Replace lib/r2.ts with storage/object-store.ts (S3-compatible: S3_ENDPOINT, S3_REGION, S3_FORCE_PATH_STYLE, S3_BUCKET, SSE settings; streaming download; multipart upload); R2 becomes one configuration. Controllers never call it directly.

Acceptance: tests - type spoofing rejected, duplicate returns the existing record, atomicity (simulated Inngest failure -> outbox retries), flat memory for a generated 200 MB stream, the 21st file rejected.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(evidence): single atomic intake path with hashing, type sniffing, AV hook, dedupe, outbox". Do not push. Do not start the next prompt.
~~~


---

## P09 — Pipeline v2 (Inngest)

Commit: `refactor(pipeline): staged idempotent evidence pipeline with status log, anchoring first`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P09: rebuild the Inngest evidence pipeline. Evidence [R]:
- The pipeline reads the DB outside step.run (re-executed on every replay). Large ParsedChunk[] arrays travel as step outputs (size-limited, re-serialised at every step).
- ownership.create inside the resolve step is not idempotent, so retries duplicate rows. Ownership from an FIR sentence is stored with hard-coded reliability HIGH / confidence 0.9 although it is only a claim.
- Face detection only runs when GPT-4o-mini said containsFace, and the early `chunks.length === 0` return skips faces for photographs without text. face-processing derives identity hints from the FILE NAME (an artefact of the synthetic dataset's naming).
- Ledger anchoring is the LAST step, so any earlier failure leaves evidence un-anchored. No concurrency, throttle, idempotency key or onFailure handler. CDR/bank branches duplicate code; inngest/index.ts is a 289-line god function.

Build inngest/ as: client.ts, types.ts, functions/process-evidence.ts (router), pipelines/{document,tabular,image}.pipeline.ts, steps/*.ts (one file per step). Steps call services; services never import Inngest.
1. Stage machine persisted in EvidenceStageLog(evidenceFileId, stage, status, startedAt, finishedAt, error, metrics Json) and EvidenceFile.processingStatus: SCAN_VERIFY -> ANCHOR_ORIGINAL (ledger, FIRST) -> ANALYZE (P12 document service) -> EXTRACT (P13 NER; tabular files only produce an import PREVIEW, never a silent import) -> PERSIST_CHUNKS (Postgres) -> EMBED_INDEX (P07) -> LINK_ENTITIES (P14, idempotent upserts) -> PROJECT_GRAPH (outbox, P15) -> FACES (P19, driven by the real face detector) -> COMPLETE. Every step is idempotent (deterministic ids, ON CONFLICT) and safe to retry.
2. Function config: retries, concurrency {limit: PIPELINE_CONCURRENCY, key: event.data.caseId}, throttle for embedding/LLM calls, idempotency 'event.data.evidenceFileId', onFailure handler (mark FAILED, audit, SecurityAlert on repeats), timeouts, cancelOn evidence.archived.
3. Persist chunks BEFORE embedding; step outputs carry ids and counts only. Page or batch large PDFs and 50k-row tabular files.
4. Delete filename-based person hints, LLM-gated face detection and hard-coded confidences (derive confidence from extractor confidence and source type; an ownership claim from an FIR is UNVERIFIED until corroborated). Add a unique constraint so Ownership(personId, assetType, phoneId / vehicleId / bankAccountId) cannot duplicate; use upserts.
5. POST /api/evidence/:id/reprocess (SUPERVISOR, audited, choose a start stage) and GET /api/evidence/:id/timeline (feeds the UI).
6. Tests with @inngest/test or a fake step runner: a retry after partial failure creates no duplicates; a failure marks FAILED with the error; the concurrency key is respected; anchoring happens before extraction; a photo with no text still reaches FACES.

Acceptance: the old inngest/index.ts is gone; every file < 400 lines; tests green.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "refactor(pipeline): staged idempotent evidence pipeline with status log, anchoring first". Do not push. Do not start the next prompt.
~~~

---

## P10 — Ledger v2 (real tamper-evidence) and warrant workflow

Commit: `feat(ledger): signed sequenced hash chain, Merkle checkpoints, external anchoring adapters, warrant workflow`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P10: ledger v2 and the warrant workflow. Evidence [R unless noted]:
- ledger-service queries "WarrantAccess" but the real table is warrant_access [E: migration list]; it inserts anchorType 'EVIDENCE' into an enum that only has EVIDENCE_HASH / AUDIT_BATCH / GRAPH_SNAPSHOT; warrant `resource` strings such as 'faceMatch' are not enum values. Result: evidence anchoring and every warrant check fail (face confirm/reject and entity resolution return 500).
- chain = sha256(previousHash + hash) stored in the SAME database the app can write, so a DB admin can recompute the whole chain undetectably. Read-latest-then-insert without a lock forks the chain under concurrency and verify-chain then reports false tampering. The hashed payload excludes resourceType, resourceId and timestamps.
- /verify-hash compares with the LATEST anchor, so re-anchoring a tampered hash makes it verify. tx-history loads and verifies whole tables per request. No route issues warrants.

Build in ledger-service/ (its own database and DB user, not the app's; files < 400 lines):
1. LedgerProvider interface {anchor, verify, proof, head, checkpoint}. Default PostgresChainProvider: table ledger_entry(seq bigserial, id uuid, type, resourceType, resourceId, version, payloadHash, prevHash, entryHash, signature, signerKeyId, createdAt). Canonical JSON (sorted keys, RFC 8785 style); entryHash = sha256(canonical(entry) || prevHash); single writer through pg_advisory_xact_lock; Ed25519 signature (@noble/ed25519) with a key loaded from a secret file behind a KMS/HSM seam (no key text in env). First anchor wins per (resourceType, resourceId, version): a conflicting payloadHash raises a TAMPER alert instead of replacing.
2. Merkle checkpoints every N entries or T minutes: ledger_checkpoint(fromSeq, toSeq, root, signature, externalAnchor Json). Inclusion proofs (GET /proof/:id) and incremental verification (GET /verify-chain?fromSeq=&toSeq=), never a full-table scan per request.
3. External anchoring adapters behind LEDGER_EXTERNAL=none|immudb|rfc3161|nbf: immudb (immudb-node, verified set/get), an RFC 3161 timestamp authority (TSA_URL; store the token), and an NBF/Vishvasya adapter STUB. MeitY launched the National Blockchain Framework in Sept 2024: the Vishvasya blockchain-as-a-service stack (permissioned platforms) hosted at NIC data centres in Bhubaneswar, Pune and Hyderabad, plus the NBFLite sandbox [V]. Ship only the interface and config, not an implementation. immudb: its GitHub release notes for v1.9DOM.2 say 'license update to BSL' [V], so it is no longer plainly Apache-2.0; make the immudb adapter OPTIONAL and get the licence reviewed before shipping. The RFC 3161 adapter has no such dependency. Document plainly that Postgres-only mode is tamper-EVIDENT inside the DB trust boundary only.
4. Anchored objects (hashes only, never personal data): original evidence hash at intake; derived-artifact hashes (OCR text, converted files) with derivedFrom; audit-chain checkpoints (P06); export manifests (P22); warrant grants and revocations; ER merge/unmerge and graph-write approval decision hashes.
5. Warrant workflow in the server: WarrantRequest(caseId, resource enum {FACE_SEARCH_CROSS_STATION, BULK_FINANCIAL, CROSS_CASE_ER, TOWER_DUMP, ...}, requestedById, legalBasis text, orderReference, orderEvidenceFileId, status, approvedById, approvedAt, expiresAt, ledgerEntryId). Endpoints request / approve / reject / revoke; approver != requester and SUPERVISOR or higher (two approvals for RESTRICTED cases); step-up MFA (P05). requireWarrant(resource) derives the case from the target resource, checks DB + ledger proof (cache 60 s) and audits every use. Fix the enum/table/URL bugs and delete the "mock ledger" language from comments and docs.
6. Server ledger client: LEDGER_SERVICE_URL, timeouts, retries, idempotency keys, circuit breaker. An anchor failure never blocks intake; it raises an alert and retries through Inngest.

Acceptance: tests - parallel anchors keep one linear chain; mutating a stored payload breaks verify; a conflicting re-anchor raises TAMPER; a checkpoint proof verifies; warrant expiry and revocation are enforced; approver == requester is rejected.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(ledger): signed sequenced hash chain, Merkle checkpoints, external anchoring adapters, warrant workflow". Do not push. Do not start the next prompt.
~~~

---

## P11 — Importers for real CDR, bank and UPI data

Commit: `feat(import): profile-based tabular importers with real dry-run, Indian formats, dedupe, bulk writes`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P11: rebuild the CDR / bank / UPI importers for real files. Evidence [R]:
- Dates go through new Date(str): "03/04/2026" is read as 3 March (Indian files are DD/MM) and IST is treated as server-local time. Amounts go through parseFloat: "1,25,000.00" becomes 1.
- Importers accept only the synthetic column names (calling_number, Transaction_ID ...). Channel, UTR/reference and narration columns are mapped and then thrown away (no schema fields). Phone numbers and plates are not normalised. No dedupe: re-uploading a file doubles every row. Only CSV is accepted.
- Rows are inserted one by one inside a single 60 s interactive transaction with a Neo4j write per row (100k rows time out and roll back). Person linkage by lower-cased names collapses different people called "Rajesh Kumar". The IMEI/IMSI in a CDR belongs to the TARGET subscriber, but the code attaches it to whichever number is in the "calling" column. phone.imei is overwritten, losing device history.

Build server/src/importers/ (each file < 400 lines):
1. Reading: CSV/TSV/pipe/semicolon, XLSX/XLS (exceljs streaming reader), TXT; encoding detection (chardet + iconv-lite, BOM), streaming parse (csv-parse), header normalisation (trim, lowercase, punctuation stripped, synonym table).
2. Profiles: JSON profiles in importers/profiles/ with header aliases, date formats, delimiter, direction rules; automatic profile detection by header-fingerprint score; below threshold return needsMapping with a suggested mapping for a UI mapping wizard; user-saved ImportProfile per station. Ship a generic CDR profile and a generic bank-statement profile built from common column names (A-Party / B-Party / call date / time / duration / first & last cell id / IMEI / IMSI / call type; date / narration / ref no / withdrawal / deposit / balance / Dr-Cr) [? operator- and bank-specific layouts differ: do NOT invent them; add a documented process and a gitignored server/test/fixtures/private/ folder where maintainers drop real samples to author profiles].
3. Normalisers (unit-tested): dates with luxon and explicit formats in Asia/Kolkata, stored as UTC plus the source local string; if a column is ambiguous between dd/MM and MM/dd, infer from the data (any day > 12) or require confirmation; amounts stripped of currency symbols and lakh grouping, parentheses negative, Dr/Cr suffix, held as decimal.js (never float); phones parsed with libphonenumber-js, default region IN, stored E.164, trunk 0 / 91 handled, alphanumeric SMS senders kept as SENDER (not Phone); Indian plate normalisation; IMEI Luhn check; IMSI with MCC 404/405; IFSC ^[A-Z]{4}0[A-Z0-9]{6}$; UPI VPA and NEFT/IMPS/RTGS counterparty extraction from narration through pluggable per-bank narration parsers (patterns vary by bank; include a generic parser and tests from supplied samples).
4. Schema (migration): CallRecord + callType (VOICE_MO | VOICE_MT | SMS_MO | SMS_MT | DATA | OTHER), direction, targetMsisdn, imei, imsi, firstCellId, lastCellId, lac, roamingCircle, rawRowHash with @@unique([caseId, rawRowHash]); CellTower(cellId, lac, mcc, mnc, lat, lng, azimuth, sector, address, operator); Transaction + mode (UPI | IMPS | NEFT | RTGS | ATM | CHEQUE | CARD | OTHER), referenceNo (UTR/RRN), narration, direction, balanceAfter, currency, counterpartyRaw, rawRowHash with @@unique([caseId, rawRowHash]); BankAccount + holderName; PaymentHandle(accountId, vpa); PhoneDeviceHistory(phoneId, imei, imsi, firstSeen, lastSeen, source). Phone.number is E.164 unique.
5. Semantics: a CDR describes ONE target subscriber; derive caller/callee from direction and attach IMEI/IMSI to the target. Bank statements describe ONE account holder; counterparties stay as unresolved strings plus optional ER candidates (P14). Never link people to accounts by lower-cased name.
6. Writes: createMany({skipDuplicates}) in 5k batches (or COPY via pg-copy-streams); graph projection via the outbox (P15). Inngest steps process 50k-row slices with progress; memory stays bounded by streaming.
7. Human-in-the-loop: POST /api/evidence/:id/import/preview (parse + validate + stats + first 20 normalised rows + warnings, ZERO writes) and POST /api/evidence/:id/import/commit (needs permission, audited, idempotent). The chat "ImportCsv" proposal uses the same two endpoints; nothing is written before commit. Row-level error report downloadable; importSummary stored on EvidenceFile.
8. Delete cdr-import.service.ts and transaction-import.service.ts once replaced; remove synthetic-only assumptions everywhere.

Acceptance: fixtures (checked in, test-only, in REAL formats: DD/MM/YYYY dates, pipe-delimited CDR, lakh-grouped amounts, Windows-1252 encoding, UTF-8 BOM, xlsx) import correctly; re-import creates no duplicates; a 200k-row file imports within memory limits; preview writes nothing.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(import): profile-based tabular importers with real dry-run, Indian formats, dedupe, bulk writes". Do not push. Do not start the next prompt.
~~~

---

## P12 — Document intelligence (OCR, tables, enhancement, SVG)

Commit: `feat(docs-service): layout-aware analysis, multilingual OCR, conservative enhancement, SVG sanitising`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P12: turn document-enhancement-service into the single document-analysis service and remove duplicate OCR from Node. Evidence [R]:
- The enhancement calls never work: Node sends header INTERNAL_SERVICE_KEY, FastAPI requires x-internal-service-key (fixed in P05); failures are swallowed so the fallback silently runs without enhancement.
- OCR is English only (Dockerfile installs tesseract-ocr-eng, Node uses tesseract.js 'eng'), although FIRs are commonly Hindi/Gujarati/Marathi. tesseract.js creates a new worker per image.
- Enhancement = grayscale + deskew via minAreaRect (angle convention changed in OpenCV >= 4.5) + CLAHE + fastNlMeansDenoising + GLOBAL Otsu binarisation; global Otsu wrecks unevenly lit phone photos, and Tesseract binarises itself.
- Every image is base64-sent to OpenAI gpt-4o-mini Vision (police evidence to a US service; face gating by an LLM). PDF parsing (pdf-parse) flattens tables (bank statements, FIR forms), cannot open password-protected PDFs (common for statements), and any single blank page triggers a whole-document OCR. DOCX images and tables are lost; legacy .doc is rejected; svg/tiff/webp/heic are unsupported. Derived artefacts (OCR text, enhanced images) are not stored or hashed.

Build (Python service; keep endpoints < 400 lines per module):
1. POST /analyze -> per page: text blocks with bbox and per-word confidence, tables (rows/cells), embedded images, detected scripts/languages, quality metrics (blur, skew, contrast, dpi), page class (text | scan | mixed). Use Docling (layout + tables) with a multilingual OCR backend (PaddleOCR PP-OCRv5 / RapidOCR, which cover Devanagari and other Indic scripts) and keep ocrmypdf `--skip-text` with `-l hin+eng+guj+mar` (install the language packs) as a fallback; page-level OCR only for pages that need it. [? verify install size, licences and accuracy on Hindi/Gujarati samples before defaulting; make the engine configurable]
2. Password-protected PDFs: accept an optional password (never logged) and decrypt with qpdf. Table extraction (Docling / pdfplumber) returns structured JSON that the tabular pipeline can import; layout hints (headings, sections) for structure-aware chunking.
3. POST /enhance-image: CLASSICAL steps only, in this order: EXIF-orientation fix, robust deskew (Hough or the `deskew` library, not the raw minAreaRect angle), shadow removal + adaptive (Sauvola) threshold ONLY on the OCR copy, light denoise. Never generative upscaling for evidence. The original is never modified. Returns the derived image with tool, version and parameters.
4. POST /convert (.doc/.rtf/.odt -> .docx/.pdf through LibreOffice headless with a timeout and sandbox); POST /rasterize-svg: sanitise SVG with defusedxml (drop script, foreignObject, external references, XXE), extract <text> nodes, rasterise with resvg/cairosvg; SVG is never returned or rendered as-is. Support webp/tiff/heic (pillow-heif). Extract EXIF (device, time, GPS) into structured metadata; extract embedded images from PDFs/DOCX for the face pipeline.
5. Hardening: fail closed on the key header, non-root user, read-only filesystem where possible, per-request timeouts and page/dimension/size limits, a subprocess timeout for ocrmypdf/LibreOffice, temp files always deleted.
6. Server side: delete parsers/image/extract-image-text.ts (tesseract.js + OpenAI Vision) and pdf-parse; parsers call the service and map its output to ParsedChunk with metadata {page, bbox, sectionPath, tableId, startOffset, endOffset, ocrConfidence}. xlsx/txt/json go to the tabular pipeline; docx text through the service (keeps tables). Every derived output is stored as an EvidenceArtifact (kind OCR_TEXT | ENHANCED_IMAGE | TABLE_JSON | CONVERTED | THUMBNAIL) with sha256, tool, toolVersion, params, and its hash is anchored with derivedFrom (P10). Low-confidence pages set NEEDS_REVIEW; an optional on-prem vision-language OCR pass (P20 provider) may propose text but is flagged as machine-suggested.
7. Chunking: structure-aware (sections, table rows) with parent/child ids for small-to-big retrieval (P17); keep character offsets for citation highlighting.

Acceptance: pytest fixtures generated in the test (text PDF, scanned PDF, mixed, password-protected, table PDF, tilted phone photo, Hindi page, hostile SVG with script and external entity) pass; Node tests use a fake service; no OpenAI Vision or tesseract.js remains.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(docs-service): layout-aware analysis, multilingual OCR, conservative enhancement, SVG sanitising". Do not push. Do not start the next prompt.
~~~

---

## P13 — NER v2 (rules + multilingual models + structured extraction)

Commit: `feat(ner): validated rule layer, GLiNER+IndicNER ensemble, offsets/confidence, FIR field parser`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P13: rebuild NER. Evidence:
- [E: ran the service's regexes] INDIAN_PLATE_REGEX is case-insensitive with optional separators, so date phrases such as "on 12 Jan 2026" and "in 5 Mar 2025" are extracted as VEHICLES. PHONE_REGEX is a 3-3-4 US pattern: the 12-digit Aadhaar and UTR numbers are extracted as PHONES, while common Indian formats "98765 43210" and "+91 98765 43210" are MISSED and "+91-9876543210" loses its plus sign.
- [R] spaCy en_core_web_sm handles English only; IndicNER covers PER/LOC/ORG in Indic scripts. langdetect on a single chunk is unreliable for Hinglish and non-deterministic (no seed). No offsets or confidences, so no evidence highlighting. Relations are naive English SVO triples that nothing consumes. Entities are stored as a JSON blob inside Pinecone metadata (P07 removes that).
- [R] extract-structured-fields.ts uses a label map built for the synthetic form ("Full Name : ...", "System User ID"); real FIRs follow the numbered statutory layout (district, police station, year, FIR no., acts and sections, occurrence details, informant, accused particulars, properties, contents). Extraction runs per CHUNK, so forms split across chunks lose their structure.

Build:
1. ner-service pipeline (modules < 300 lines): (a) rules layer with validators: Indian mobile (?:\+?91[-\s]?|0)?[6-9]\d{4}[-\s]?\d{5} plus STD landlines, email, URL, IPv4/IPv6, UPI VPA, IFSC, bank account (context-anchored), PAN (structure check), Aadhaar (12 digits + Verhoeff checksum), IMEI (15 digits + Luhn), IMSI (MCC 404/405), vehicle plates (uppercase-only, valid state/UT code list, BH series; reject anything that looks like a date), crypto wallet addresses (BTC, ETH, TRON), amounts (Rs / ₹ / lakh / crore), dates and times via dateparser with Indian formats, FIR numbers, law sections ("Section 103 BNS", "u/s 302 IPC" -> normalised), kinship patterns (S/o, D/o, W/o, R/o) that yield person + parent + address. (b) statistical: GLiNER multilingual (zero-shot labels: person, accused, complainant, victim, witness, location, organization, weapon, vehicle, phone, date, amount) plus IndicNER for PER/LOC/ORG in Indic scripts, merged by span-overlap resolution with confidences [? check each model checkpoint's licence]. (c) optional LLM structured extraction (JSON-schema constrained, through the P20 provider interface) for FIR narratives that PROPOSES parties, roles and events with evidence spans; results are cross-validated by (a)/(b) and never auto-applied. (d) language handling by Unicode script ranges + a Hinglish detector, per-sentence routing, sliding windows within the token limit (no 2000-char hard reject), transliteration normalisation (IndicXlit or indic-transliteration) to produce matching variants.
2. Output contract: entities {start, end, text, label, normalized, confidence, source (rule | gliner | indic | llm)}, relations {subject, predicate, object, evidenceSpan, confidence}, piiFlags. Aadhaar and similar identifiers are stored MASKED (last 4 + keyed HMAC for dedupe), never in clear [? confirm current legal restrictions with counsel]. Batch endpoint, /readyz that verifies models are loaded, model weights baked into the image (no runtime downloads).
3. Server: a batch ner-client with retries and timeouts; new table ExtractedEntity(id, evidenceFileId, chunkId, label, text, normalized, start, end, confidence, source); stop writing entities into Pinecone metadata.
4. Replace extract-structured-fields.ts with a document-level FIR parser (statutory numbered layout, English/Hindi/Gujarati/Marathi labels) plus a generic key-value extractor; run it on the WHOLE document before chunking; fields carry page and offsets. Delete the synthetic-only labels (e.g. 'system user id').
5. Tests (realistic snippets, English/Hindi/Hinglish): dates never become vehicles; Aadhaar/UTR never become phones; all Indian phone formats normalise to E.164; Verhoeff and Luhn reject bad numbers; kinship and section patterns parse; unit tests for span merging; a small labelled set with precision/recall thresholds in CI.

Acceptance: pytest + bun tests green; the sample FIR fixtures produce the expected entities with offsets.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(ner): validated rule layer, GLiNER+IndicNER ensemble, offsets/confidence, FIR field parser". Do not push. Do not start the next prompt.
~~~

---

## P14 — Entity resolution v2 (non-destructive merge)

Commit: `feat(er): blocked fuzzy+phonetic+secondary-signal scoring, case-scoped candidates, reversible merge`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P14: entity resolution v2. Evidence [R]:
- resolveExtractedPersons loads ALL persons into memory per call and blocks on the first two Metaphone characters, so "Rajesh" and "Rakesh" and Devanagari names fall in different blocks; every unmatched name creates a new Person even when no candidate exists, and new persons are not linked to the case (PersonCase) at all.
- EntityResolutionCandidate has no caseId, so candidates cannot be scoped or warrant-checked; listCandidates returns everything system-wide. Its secondary-signal bonus (shared phone/vehicle) is defined but never used.
- confirmCandidate is DESTRUCTIVE: it hard-deletes the source Person, without re-pointing FaceEmbedding, Ownership, CoOccurrence, FamilyOrAssociate or PersonCase rows (FK errors or silent loss), leaves the source node orphaned in Neo4j, and updates Neo4j fire-and-forget. The status check is outside the transaction (double-confirm race). There are four @ts-ignore lines.
- Name variants are handled by a few string replacements (mohd/mohammed, sh->s, ph->f) in name-variant-match.service.ts; no cross-script matching (Rahul / राहुल).

Build:
1. Candidate generation: pg_trgm (similarity + GIN index on normalised names) plus phonetic keys stored on Person (metaphone of the transliterated Latin form + an Indic-aware key: v/w, sh/s/ś/ṣ, aspirates, vowel length, doubled consonants); strip honorifics/titles (Shri, Smt., Mohd, Sardar) and handle initials, father's name ("S/o"), aliases and nicknames. Cross-script through transliteration (IndicXlit or indic-transliteration). No in-memory full scans.
2. Scoring: Fellegi–Sunter-style weighted evidence (name similarity, father's-name similarity, DOB/age band, address token overlap, shared phone/IMEI/account/vehicle, face-similarity tier from P19, co-occurrence in the same case) -> probability and tier (HIGH/MEDIUM/LOW) with an explanation payload the UI shows. A candidate is NEVER auto-merged; every decision is human.
3. Scope: candidates carry caseId (migration) and are generated within a case; cross-case candidates need the P10 warrant. Add explanation Json, tier, decisionReason, reviewedById/At. New persons extracted from evidence are linked to the case through PersonCase with role UNKNOWN until confirmed.
4. Merge: table PersonMerge(sourceId, targetId, mergedById, reason, sourceSnapshot Json, mergedAt, undoneAt). In ONE transaction re-point PersonCase (dedupe by unique), FaceEmbedding, Ownership, CoOccurrence, FamilyOrAssociate, PhysicalProximity and other candidates; union aliases; keep the source Person row soft-deleted with mergedIntoId (hidden from lists). Race-safe status change with updateMany where status=PENDING (count must be 1). Emit an outbox event so the graph projector (P15) re-points relationships. POST /api/entity-resolution/merges/:id/undo (SUPERVISOR, step-up MFA) restores from the snapshot. Anchor the decision hash on the ledger (P10). Audit every decision.
5. API: candidates by case with filters and pagination; a candidate detail with side-by-side evidence snippets and faces; bulk reject; GET /api/people/:id profile (aliases, identifiers, cases in the caller's scope, assets, associates, merge history). Remove the @ts-ignore lines.
6. Tests: cross-script pairs (Rahul/राहुल/Rahool, Mohammed/Mohd/Muhammad, Krishna/Kishan negative controls), merge preserves every FK, unmerge restores, concurrent confirms produce one merge, performance test on 100k persons (candidate query < 200 ms with the index).

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(er): blocked fuzzy+phonetic+secondary-signal scoring, case-scoped candidates, reversible merge". Do not push. Do not start the next prompt.
~~~

---

## P15 — Graph model and analytics repair

Commit: `fix(graph): case-scoped model, constraints and indexes, outbox projector, GDS cypher projection, real analytics`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P15: repair the graph. Evidence [R]:
- Writers set caseId on CALLED / TRANSFERRED_TO / CO_OCCURRED_WITH edges only. Person, Phone, BankAccount and Vehicle nodes have no caseId; OWNS and ASSOCIATED_WITH edges have none either. graph-write-executor matches `p.caseId = $caseId` on NODES, so all three link proposals can never match, and EvidenceFile nodes are never created. Case-scoped read Cypher cannot traverse person -> phone.
- Constraints exist for Phone.number, Vehicle.plateNumber and BankAccount.accountNumber, but writers MERGE by `id` (and BankAccount uses `number`), so the ids are unindexed: every MERGE scans the label. No index on relationship id or caseId.
- Each edge opens its own session; CDR/transaction import writes to Neo4j INSIDE the Postgres transaction (Neo4j keeps edges if Postgres rolls back).
- Analytics: gds.graph.project.cypher is deprecated; gds.linkprediction.commonNeighbors/jaccard/adamicAdar.stream do not exist (only alpha functions do) [V: GDS docs list legacy Cypher projection as deprecated and topological link prediction as gds.alpha.linkprediction.* functions]. The projection returns ALL Person nodes, so centrality returns every person's name from other cases (cross-case leak). Only CO_OCCURRED_WITH | ASSOCIATED_WITH edges are used, ignoring calls and money. Neo4j Community has no RBAC.
- NLQ write proposals only ever write to Neo4j, so Postgres (the declared source of truth) and the graph diverge.

Build:
1. Model: nodes are global entities (Person, Phone, BankAccount, Vehicle, Location) plus (:Case {id}) and (:Evidence {id, caseId, type}). Every relationship carries caseId, id, sourceEvidenceId, confidenceScore, reliability. Person-case links are (:Person)-[:INVOLVED_IN {role, caseId}]->(:Case). MENTIONED_IN links persons to Evidence with the text span. Update docs/graph-schema.md.
2. Constraints/indexes (apply at startup and via graph:constraints): unique id on every label; indexes on relationship id and caseId per type (CREATE INDEX ... FOR ()-[r:CALLED]-() ON (r.caseId)); fix the misnamed properties.
3. Projection: Postgres is the source of truth. A graph-projector Inngest function drains OutboxEvent rows and applies batched UNWIND ... MERGE by id (5k rows per transaction, idempotent, retried). Remove every Neo4j write from inside Postgres transactions. Script graph:rebuild --case <id> re-projects from Postgres. A drift job compares per-case counts (and a sample hash) between Postgres and Neo4j and alerts.
4. NLQ writes: proposals write to Postgres first (Ownership / FamilyOrAssociate / CoOccurrence with source AGENT_APPROVED and approvedById), then project; rewrite graph-write-executor for the new model; ImportCsv commits the P11 preview.
5. Analytics rebuilt on a case-scoped subgraph: derive a person-level COMMUNICATES graph (Person-OWNS->Phone-CALLED->Phone<-OWNS-Person, weighted by call count/duration) and a TRANSACTS graph (money flows) by Cypher aggregation; also phone-level analytics for unresolved numbers. GDS via the Cypher projection aggregation (`MATCH (s)-[r]->(t) WHERE r.caseId = $caseId ... WITH gds.graph.project($name, s, t, {...}) AS g RETURN g`) restricted to the case's nodes and relationships (never all Person nodes); algorithms: degree, betweenness, PageRank, Louvain/Leiden, nodeSimilarity, shortest path, k-hop neighbourhood. Link prediction implemented in plain Cypher (common neighbours, Jaccard, Adamic–Adar). Results cached in AnalyticsSnapshot(caseId, kind, graphVersion, payload, computedAt), invalidated by a per-case graph version counter; heavy runs go through Inngest with status polling; timeouts and row caps. Explanations use the real stored reliability.
6. Driver: pool size, acquisition timeout, encryption for neo4j+s in production, helper withReadSession/withWriteSession that always closes.
7. Document that Community cannot enforce per-case access: all reads go through P16's typed tools; note the Enterprise/alternative-engine upgrade path.
8. Tests: pure unit tests for the Cypher builders; integration tests against Neo4j via testcontainers, skipped when Docker is unavailable; a cross-case leak test (two cases sharing a phone; case A's analytics never return case B's persons or edges).

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "fix(graph): case-scoped model, constraints and indexes, outbox projector, GDS cypher projection, real analytics". Do not push. Do not start the next prompt.
~~~

---

## P16 — Agent tools, Cypher guard, durable approvals

Commit: `feat(agent): typed graph tools, AST-guarded text2cypher, entity grounding, Postgres checkpointer`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P16: make the agent safe and useful. Evidence:
- [R] Case scoping of LLM-written Cypher is `cypher.includes('$caseId')`: a comment or `WHERE $caseId IS NOT NULL OR true` satisfies it, and evidence text placed in the prompt can steer the query (indirect prompt injection). The regex denylist also blocks legitimate words inside strings.
- [E] The validator's label regex /:\s*(\w+)/ flags every time literal ('2026-03-04T22:30:00' yields "30" and "00" as unknown schema elements), so time-window questions are always rejected.
- [E] analyzeIntent interpolates the user's question into the template string; a question containing {urgent} throws "Missing value for input urgent".
- [R] Mentions are extracted with /\b[A-Z][a-z]+.../: lowercase or Devanagari names are missed, and sentence-initial words ("Show", "Who") are treated as person mentions and fuzzy-matched. The write path never resolves names to ids, so the LLM must invent Person ids; validateProposal only checks that ids exist, not that they belong to the case. MemorySaver keeps pending approvals in process memory (lost on restart, unbounded growth, single instance only). resumeChatQuery never checks thread ownership.

Build:
1. server/src/agent/tools/: parameterised, case-scoped, typed tools with Zod schemas usable as LangGraph tools - findPerson, getProfile, neighbors(personId, depth<=3, edgeTypes, timeRange), pathBetween(a, b, maxHops<=6), callsBetween, topContacts, commonContacts, moneyFlow(accountId, direction, depth, minAmount), timeline(entityId, range), evidenceFor(entity), communityOf, centralityTop. Each is a Cypher/SQL template whose caseId comes from the SERVER context (never from the model), with LIMIT and timeout caps, returning typed results plus provenance (edge ids, evidence ids).
2. Free-form Text2Cypher becomes an "advanced" fallback behind AGENT_FREE_CYPHER=true. Validate with a real parser (prefer @neo4j-cypher/language-support - Apache-2.0, currently a 2.0.0-next pre-release, so pin the exact version and test heavily; otherwise a conservative tokenizer that REJECTS anything it cannot parse). Allowlist clauses: MATCH, OPTIONAL MATCH, WHERE, WITH, RETURN, ORDER BY, LIMIT, UNWIND. Deny CALL, LOAD, FOREACH, SET, MERGE, CREATE, DELETE, REMOVE, apoc.*, gds.*, dbms.*. Enforce scoping STRUCTURALLY: the server injects `r.caseId = $caseId` for every relationship variable (and rejects patterns it cannot scope, unbounded variable-length paths, path length > 4); inject LIMIT <= 100; read-only transaction with timeout. Remove the includes('$caseId') check and the regex denylist. Adversarial test corpus: comments, UNION, subqueries, unicode tricks, string literals containing forbidden words, time literals (must pass).
3. Prompt hygiene: every prompt is a ChatPromptTemplate with variables (never string-interpolated user text); untrusted text (evidence chunks, memory) goes inside delimited <untrusted> blocks under an explicit instruction hierarchy; the model never chooses caseId; tool arguments are Zod-validated.
4. Grounding: resolve mentions with the NER service and the P14 resolver (case-scoped, Devanagari, lowercase); ambiguity returns a clarification with candidates from THIS case only. The write path uses a typed proposeLink tool that accepts only ids returned by grounding for this case; execution goes PG-first (P15) after human approval.
5. Durable approvals: replace MemorySaver with @langchain/langgraph-checkpoint-postgres PostgresSaver (setup script, TTL cleanup of old threads). Thread ownership: thread.userId == caller and case access re-checked on resume. Add ChatThread mapping (threadId, caseId, userId) used by P18.
6. Budgets: per-user rate limit and token/cost budget, per-call timeouts, circuit breaker per provider; clear user-facing errors (never raw Neo4j messages).
7. Tests: adversarial Cypher corpus; time-window question passes; brace-containing question works; thread ownership enforced; approval survives a process restart (persist, rebuild the graph app, resume).

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(agent): typed graph tools, AST-guarded text2cypher, entity grounding, Postgres checkpointer". Do not push. Do not start the next prompt.
~~~

---

## P17 — RAG v2 (routed hybrid retrieval, real CRAG, cited and verified answers)

Commit: `feat(rag): routed hybrid retrieval, RRF, rerank on question, per-chunk CRAG, cited grounded answers, eval harness`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P17: implement the advanced RAG pipeline. What exists [R]: HyDE (LLM hypothetical passage replaces the query), Pinecone rerank, an LLM relevance grade over the concatenated top 5 with one rewrite, opt-in hybrid search, LangGraph. Gaps:
- Retrieval only helps write Cypher; the chat's assistant message is "Returned N result(s)"; there is no cited answer.
- HyDE always replaces the query and the reranker scores against the hypothetical document, not the question. HyDE is weak for exact identifiers (names, numbers, plates) because the model has no knowledge to imagine them [?: common guidance is to pair it with keyword search, skip it for short or exact queries, and retrieve with both the query and the hypothetical passage].
- Grading is a single coarse call; after an AMBIGUOUS rewrite the new results are not re-graded and are used anyway. INCORRECT just drops context (no fallback). Default RAG_PIPELINE_MODE is still `legacy`; the agentic path makes 3+ sequential LLM calls per question.
- [?] Corrective RAG (CRAG, Yan et al. 2024): a lightweight evaluator scores each retrieved document -> Correct (refine with decompose-then-recompose), Incorrect (discard and use another source; the paper uses web search), Ambiguous (combine). Reciprocal-rank fusion (k=60) is the usual way to merge dense and sparse lists.
- [V] Contextual retrieval (prepend a 50-100-token chunk-specific context before embedding and BM25): contextual embeddings cut top-20 retrieval failures by 35% (5.7% -> 3.7%), adding contextual BM25 by 49% (-> 2.9%), adding reranking by 67% (-> 1.9%) in Anthropic's own benchmarks; gains vary by corpus. Anthropic also notes that a knowledge base under ~200k tokens can simply go in the prompt.

Build server/src/rag/ (each file < 400 lines):
1. analyzeQuery({question, threadContext, caseContext}) -> {intent: LOOKUP | NARRATIVE | GRAPH | HYBRID | WRITE | SMALLTALK, entities (P13/P14 grounding), timeRange, language, standaloneQuestion (uses P18 summary)}. Rules first (identifiers => LOOKUP), small model as fallback.
2. Retrieval by intent: LOOKUP -> sparse/BM25 + exact SQL on ExtractedEntity + graph tool; NARRATIVE -> multi-query (original + 2 paraphrases) + HyDE ONLY when >= 6 words and not LOOKUP; dense retrieval for each variant (case namespace, filters: classification, evidence type, date), sparse retrieval (pgvector+tsvector or Pinecone sparse), fuse with RRF (k=60) -> top 40 -> cross-encoder rerank against the ORIGINAL question -> top 8; GRAPH -> P16 tools; HYBRID -> both in parallel.
2b. Small-case mode: when a case's total text is below RAG_LONGCONTEXT_TOKENS (default 100k) and the provider's context window allows it, skip retrieval and answer from the whole case text (with caching); measure it against the retrieval path in the eval.
3. Indexing upgrades (P12/P13 outputs): parent-child (small-to-big) - index ~256-token children, return the parent section; optional contextual retrieval (LLM-written 50-100-token context prepended before embed and BM25; RAG_CONTEXTUAL flag; cached by contentHash; measure before defaulting on).
4. CRAG v2: score every chunk with the reranker/grader -> Correct if any score >= tauHigh, Incorrect if all < tauLow, else Ambiguous. Correct -> decompose-then-recompose (sentence-level filtering) to shrink context. Ambiguous -> ONE corrective round (rewrite, widen filters, add neighbour chunks and graph facts) and RE-GRADE. Incorrect -> no external web (closed corpus); fall back to SQL entity tables and graph tools; if still insufficient, answer "not found in this case's evidence" listing what was searched. Return grade and trace to the UI.
5. Answer synthesis with citations: [C1] -> {evidenceFileId, page, chunkId, startOffset, endOffset}, graph facts [G1] -> edge ids. The prompt states: answer only from provided context; separate "Evidence says" from "Inference"; give confidence and gaps; never present identity conclusions as fact.
6. Groundedness pass: verify each cited claim against its snippet (reranker entailment or LLM judge); remove or flag unsupported sentences; store a groundedness score.
7. Untrusted-context handling: chunks inside <untrusted_evidence id=...> blocks, instruction-like text neutralised, a corpus of injection documents in the tests.
8. Orchestration as LangGraph nodes (retrieve -> grade -> refine -> synthesize -> verify) with latency/cost budgets (fast path <= 2 LLM calls), SSE streaming of stage events, caches for embeddings and HyDE by hash, timeouts. P16's PostgresSaver stays. Make RAG_PIPELINE_MODE default to `agentic` once the eval below passes; then delete the legacy path.
9. Evaluation: `bun run eval:rag` builds a golden set from the dev synthetic dataset's ground truth (ownership, who-called-whom, which FIR mentions X) plus hand-written Hindi/Hinglish questions; reports recall@k, MRR, nDCG@10, citation precision, groundedness, answer correctness (LLM judge, fixed seed) and latency p50/p95 to docs/rag-eval/*.json. CI runs a small smoke subset with fake embeddings/LLM; a nightly job runs the full set.
10. Remove every PromptTemplate misuse; wire or delete isLlmAvailable/fallback paths.

Acceptance: unit tests for RRF, grader thresholds, refinement, citation mapping, groundedness; the injection corpus passes; the eval script runs offline against fakes and against a real provider when keys exist.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(rag): routed hybrid retrieval, RRF, rerank on question, per-chunk CRAG, cited grounded answers, eval harness". Do not push. Do not start the next prompt.
~~~


---

## P18 — Memory v2 (tiered, provenance-tagged, self-hosted)

Commit: `feat(memory): tiered thread/episodic/semantic/procedural memory with provenance, consolidation and erasure`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P18: rebuild the memory layer. Evidence:
- [R] Every question and answer is sent to mem0's hosted API (api.mem0.ai) and MEM0_API_KEY is required at startup: investigator queries with names and numbers leave the boundary.
- [R] Short-term history comes from an undocumented raw `/v1/messages/` call that returns [] silently on 404 or any error, so short-term memory can be empty without anyone noticing.
- [R] The assistant turn that gets stored is "Returned N result(s)" (or the clarification text). Cited findings, write proposals and approvals are never recorded; addMessage is skipped when the query fails; write flows store nothing.
- [R] Context assembly = last 10 messages + 5 long-term hits pasted into prompts: no summarisation, no token budget, no provenance. mem0's LLM-extracted "facts" carry no source, confidence or validity window, so a model inference can later be treated as known context.
- [R] No TTL, export, erase, legal hold, or thread listing for the UI. The (userId, runId = caseId) scoping is correct: keep that invariant.
- [V] OWASP's 2026 Top 10 for Agentic Applications lists Memory and Context Poisoning (ASI06). Its mitigations: validate/scan memory writes, segment memory by user, task and domain, use provenance and trust scores that decay or expire, keep integrity checks and versioning on the store.

Build server/src/memory/ (each file < 400 lines). Tiers:
1. Working memory: the per-request context assembler (below), not stored.
2. Thread (short-term) memory in Postgres: ChatThread(id, caseId, userId, title, createdAt, archivedAt), ChatMessage(id, threadId, role, content, citations Json, toolCalls Json, tokenCount, createdAt, redactedAt), ThreadSummary(threadId, upToMessageId, summary, tokenCount). Store the full assistant answer WITH its citations and the proposal/approval outcomes.
3. Episodic memory: CaseJournalEntry(id, caseId, userId, kind: QUERY | FINDING | DECISION | NOTE | EXPORT, summary, refs Json, createdAt) written from audit-worthy actions (queries with result refs, ER/graph approvals, exports) and from officer-authored notes.
4. Semantic memory: CaseFact(id, caseId, kind: FACT | HYPOTHESIS | DECISION | TODO, content, sourceType: EVIDENCE | USER | AGENT_INFERENCE, sourceRef {evidenceFileId, chunkId, span}, confidence, status: PROPOSED | CONFIRMED | REJECTED | SUPERSEDED, validFrom, validTo, supersededById, expiresAt, createdById, entryHash, prevHash). Bi-temporal: a contradicted fact is closed (validTo) and linked, never overwritten.
5. Procedural memory: UserPreference(userId, outputFormat, language, defaultCaseScope, ...) and SavedPlaybook(userId or station, name, steps Json) for repeatable analysis recipes.
6. Embeddings for facts/journal live in the vector store under `mem:{caseId}` (P07 rules: no text or PII in vector metadata; text stays in Postgres).

Context assembler: buildContext({caseId, userId, question}) with an explicit token budget (config, e.g. system 10%, recent turns 25%, thread summary 15%, confirmed facts 15%, retrieved evidence 35%); ranks memory items by relevance (embedding similarity) x recency decay x importance/confidence; wraps every item in a labelled block <memory kind=... status=... source=...>; only CONFIRMED facts are presented as "inspector-confirmed"; PROPOSED items appear as "unverified hypotheses"; AGENT_INFERENCE is never presented as fact.
Write rules: automatic writes are limited to (a) verbatim thread messages, (b) journal entries derived from actions, (c) PROPOSED facts created from officer notes or from findings the officer confirmed. NEVER write memory from untrusted evidence text or raw model output. Every write passes a screen (injection patterns, secrets, oversize) and must carry provenance. Facts get a per-case hash chain (reuse the P06 canonical-hash helper) so tampering is detectable.
Consolidation: an Inngest nightly job per active case summarises long threads into ThreadSummary, merges duplicate facts (embedding + entity match), applies supersession, and expires stale unconfirmed PROPOSED facts.
Forgetting and law: CHAT_RETENTION_DAYS (default 365) with legal-hold override; officers can erase their own transcripts unless the case is on hold (the audit log keeps a hash of what was erased); case closure freezes memory; a JSON export of the case journal and facts.
Providers: MemoryStore interface with the Postgres + vector-store implementation as the default; an OPTIONAL Mem0Adapter behind MEM0_ENABLED=false (self-hosted only via MEM0_HOST); remove MEM0_API_KEY from the required env.
API (all case-scoped through P04): GET /api/cases/:caseId/threads; GET /api/threads/:id/messages; DELETE /api/threads/:id (policy-aware); POST /api/cases/:caseId/facts; POST /api/facts/:id/confirm | reject | supersede; GET /api/cases/:caseId/journal; GET/PUT /api/me/preferences; playbooks CRUD. The agent (P16/P17) uses only these services.
Tests: token-budget assembler; summary created at the threshold; supersession keeps history; an injection document cannot create a fact; cross-case and cross-user isolation; TTL job; erase respects legal hold; fact chain detects tampering.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(memory): tiered thread/episodic/semantic/procedural memory with provenance, consolidation and erasure". Do not push. Do not start the next prompt.
~~~

---

## P19 — Face pipeline v2 (calibrated, licensed, reviewable)

Commit: `feat(face): swappable calibrated engines, quality gating, person-level matching, clustering, no bystander identities`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P19: rebuild face recognition for real use. Evidence:
- [V] InsightFace's code is MIT but its pretrained models (buffalo_l, antelopev2, ...) are for NON-COMMERCIAL research only; commercial use needs a licence from InsightFace (recognition-oss-pack@insightface.ai per their README). Selling this product with buffalo_l is a legal blocker. [V] OpenCV Zoo's SFace (128-d embeddings) is under Apache-2.0; check YuNet's licence file yourself [?].
- [E] Face vectors are never written under Pinecone SDK 9 (fixed in P07).
- [R] Filename-based identity hints (FIR number prefix in the file name) bias matching (artefact of the synthetic dataset). resolveNewFaceIdentity creates a new Person for EVERY unmatched face (bystanders included, no PersonCase link) and stamps the most frequent PERSON name found anywhere in the case (possibly the complainant or an officer) as FIR_INFERRED.
- [R] Matching is limited to the caller's station, so cross-station recognition, the main value of a criminal database, is impossible. The 0.65/0.85 cosine thresholds are guesses, not calibrated. Top-5 vectors are not aggregated by person. The Inngest event fires BEFORE the query, so the probe can match its own freshly upserted vector. Confirm/reject never feed back (vector metadata `status` is frozen at upsert; personId stays after reject). The `restored` flag from the service is ignored. No engine/model version is stored. Vectors travel inside Inngest events.
- [R] Service: det_size (640,640) misses small faces in large frames; GFPGAN restoration is accepted when the DETECTOR score improves, which says nothing about identity preservation [?: restoration models can alter identity, so treat enhanced faces as leads]; no recognition-quality scoring; weights download at startup (breaks air-gapped installs).

Build:
1. Python service: FaceEngine interface {detect, align, embed, quality} with engines `insightface` (loads only when FACE_MODEL_LICENSE_ACK=true; document the licensing in docs/face-licensing.md), `opencv_sface` (YuNet + SFace) as the permissive default, and a slot for a licensed vendor engine. Responses include engine, modelVersion, dim, embedding, 5 keypoints, pose, quality components. Weights are baked into the image; no runtime downloads. Multi-scale or tiled detection for group/CCTV frames (configurable det_size).
2. Quality: qualityScore from inter-ocular distance in pixels, yaw/pitch/roll, blur (variance of Laplacian), exposure, landmark-visibility occlusion proxy and detector score. Low-quality faces are stored as LOW_QUALITY: never enrolled into a person's gallery and never auto-suggested (found only by explicit request).
3. Restoration OFF by default (FACE_RESTORE=off|advisory). In advisory mode compute embeddings for the original and the restored face, require identity consistency (cosine between them >= tauId) or discard the restored one; store restored=true; a restored embedding alone can never produce a HIGH tier or an automatic suggestion; the UI shows an "enhanced" badge.
4. Server: FaceEmbedding gains engine, modelVersion, dim, qualityScore, quality Json, restored, sourceKind (PHOTO | VIDEO_FRAME | DOC_EMBEDDED), reviewedById/At, decisionReason; FaceCluster(caseId, label, faceIds); RejectedFacePair(faceId, personId). Vectors are written to the store in the same step that creates rows (never inside Inngest events), deterministic ids, namespace `faces:{engine}:{version}`; engines are never mixed.
5. Matching: aggregate per person (keep up to 5 best-quality gallery embeddings per confirmed person; score = max or mean of the top 2 across the person's templates); exclude the probe's own evidence file and itself; skip RejectedFacePair matches; scope ladder CASE -> STATION -> DISTRICT -> STATE, wider scopes need a P10 warrant or supervisor approval plus a reason code; every search is audited (FACE_SEARCH: probe hash, scope, result count) and rate-limited.
6. Calibration: scripts/calibrate-faces.py computes ROC/DET on an identity-labelled validation folder that the maintainers supply, and writes thresholds for target FMR (1e-3, 1e-4, 1e-5) per engine and version into face-calibration.json, loaded by the server. HIGH/MEDIUM/LOW map to calibrated thresholds. With no calibration file, results are labelled UNCALIBRATED and automatic suggestions are disabled. A read-only endpoint reports calibration date, set size and (when labels exist) per-group error rates.
7. Unknown faces: create NO Person. Cluster unmatched faces within a case (DBSCAN over embeddings) into FaceCluster ("Unknown #3 appears in 4 images") for the officer to name or merge. Delete the FIR-tally name inference and the filename hints; FIR_INFERRED is set only when the officer picks a suggestion.
8. Decisions: confirm/reject stamp reviewer, time and reason, update the vector-side or join-side filter, feed RejectedFacePair, audit and anchor the decision hash (P10). P14 uses the face tier as one signal.
9. POST /api/faces/search (image upload; quality report; reason code required) returns person-level candidates with score, tier, quality and side-by-side data, under a banner "investigative lead only, not identification".
10. Tests with a deterministic fake engine: self-match exclusion, per-person aggregation, rejected-pair suppression, scope escalation needs a warrant, uncalibrated behaviour, clustering, no Person created for unmatched faces, restored embeddings never HIGH.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(face): swappable calibrated engines, quality gating, person-level matching, clustering, no bystander identities". Do not push. Do not start the next prompt.
~~~

---

## P20 — Data sovereignty and provider interfaces

Commit: `feat(platform): provider interfaces, pgvector backend, S3-compatible storage, egress control`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P20: make every external dependency swappable so a government deployment can run inside India or fully offline. Evidence: text goes to OpenAI for embeddings, HyDE, Cypher generation and grading [R]; images went to OpenAI Vision (removed in P12); chats went to mem0's cloud (removed in P18); vectors live in Pinecone, whose published serverless regions include no India region [V: docs.pinecone.io/troubleshooting/available-cloud-regions - re-check]; the face index was provisioned in AWS us-east-1 [R]; evidence bytes go to Cloudflare R2; CERT-In's 2022 directions require ICT logs to be kept for a rolling 180 days within Indian jurisdiction and clocks synced to NIC/NPL time servers [V].
Build:
1. Providers behind interfaces + config (all in server/src/providers/, each < 300 lines): LLMProvider (OpenAI-compatible: LLM_BASE_URL, LLM_API_KEY, LLM_MODEL_FAST, LLM_MODEL_STRONG; structured output through JSON schema with a repair-and-retry fallback for servers without it, so vLLM/Ollama/TGI work); EmbeddingProvider (EMBEDDING_BASE_URL, EMBEDDING_MODEL, EMBEDDING_DIM; recommend a multilingual model such as bge-m3 served by TEI/vLLM/Ollama [?: benchmark on Hindi/Hinglish first]); RerankerProvider (pinecone | HTTP cross-encoder such as bge-reranker-v2-m3 | none); ObjectStore (P08); VectorStore (pinecone | pgvector | qdrant: implement pgvector now, HNSW cosine, namespaces as a column with partial indexes, hybrid via tsvector + RRF in SQL; keep Pinecone); MemoryStore (P18).
2. scripts/vector-migrate.ts copies vectors between backends by chunk id (re-embedding when the model changes) with verification counts.
3. Egress control: EGRESS_MODE=open|restricted|airgapped and one safeFetch() wrapper with a host allowlist used by every outbound HTTP call (LLM, embeddings, TSA, webhooks, Python services); in airgapped mode a non-allowlisted host throws and is logged. A lint rule or test fails on direct fetch()/axios outside the wrapper. A startup self-check prints every active external dependency and whether data leaves the boundary.
4. Data-class policy: EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS (default ROUTINE); calls carrying SENSITIVE/RESTRICTED case data to a provider not marked `in-boundary` are refused.
5. Postgres image pgvector/pgvector:pg16 in compose; migrations create extensions vector, pg_trgm, unaccent (document the superuser need). Neo4j Community stays for dev; docs explain the production options (Enterprise licence or another engine).
6. docs/DEPLOYMENT-TOPOLOGIES.md: (A) cloud dev (OpenAI + Pinecone), (B) India-hosted VPC, (C) on-prem/air-gapped (vLLM/Ollama, pgvector, MinIO, RFC 3161 or a local TSA) with hardware sizing hints and the exact env for each. Include the CERT-In log and NTP requirements [V] in the ops checklist.
Acceptance: the full pipeline runs in a test profile with only in-process fakes and EGRESS_MODE=airgapped; the egress test proves nothing else is contacted; pgvector passes the same VectorStore contract tests as the Pinecone fake.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(platform): provider interfaces, pgvector backend, S3-compatible storage, egress control". Do not push. Do not start the next prompt.
~~~

---

## P21 — Investigator feature set I: CDR toolkit

Commit: `feat(cdr): common numbers, tower dump, IMEI/IMSI swap detection, location trail, follow-up and conference calls`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P21: give inspectors the CDR analysis they do by hand today. Today [R]: only a per-caller burst detector loading all rows into memory, and generic centrality; no cell-tower data, no IMEI/IMSI logic, no timeline. These are the standard call-record analyses investigators use [?: standard practice; validate the list with real investigators].
Build server/src/cdr/ (each file < 400 lines; SQL with window functions and CTEs, all case-scoped, paginated, timeout-capped):
1. Tower master: import CellTower (cellId, lac, mcc, mnc, lat, lng, azimuth, sector, address, operator) from operator CSV via the P11 importer path; resolve first/last cell ids of each CallRecord to a tower; unknown towers stay unknown.
2. Analyses (each a service + endpoint + Zod schema): commonNumbers(targets[], range) - numbers contacted by >= 2 targets with counts, first/last contact; topContacts(target, range) - frequency, total duration, night-call ratio; firstLast(target, counterparty); imeiImsiMap(target) - SIM swap (one IMEI with several IMSIs/numbers over time) and handset swap (one number with several IMEIs), with overlap analysis and a location-continuity score; towerDump({towers[], window}) - numbers present, intersection across several dumps, repeated presence; locationTrail(target, range) - ordered cell sectors with dwell times, clustered into places (DBSCAN over tower coordinates), night/day locations flagged as INFERENCE; conferenceCalls() - overlapping calls to different numbers within X seconds; followUpCalls(a, b, N minutes) - A calls B, then B calls C; activityHeatmap (hour x weekday); roaming/abroad periods; SMS analysis; burst detection in SQL (sliding-window count) replacing the in-memory version.
3. Performance: indexes (caseId, targetMsisdn, occurredAt), BRIN on occurredAt, materialised views for large cases refreshed by Inngest; every endpoint streams or pages; hard row caps with a "narrow your filter" message.
4. Honesty and law: a tower gives a COVERAGE area (sector wedge from azimuth), never a point location; the UI labels it so. towerDump requires the P10 warrant (TOWER_DUMP); every run is audited with parameters; exports (CSV/XLSX) embed the query parameters, generation time and a SHA-256 of the file, and are audited.
5. UI hooks for P23/P24: typed response shapes exported through the OpenAPI pipeline.
Acceptance: unit tests over fixture data for each analysis with hand-computed expectations; a 1M-row fixture answers commonNumbers and towerDump within 3 s on the dev machine (record the timing); no endpoint loads a whole table into memory.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(cdr): common numbers, tower dump, IMEI/IMSI swap detection, location trail, follow-up and conference calls". Do not push. Do not start the next prompt.
~~~

---

## P22 — Investigator feature set II: money trail, court-ready export, sensitive-subject protection

Commit: `feat(case): money-trail tracer, BSA s.63 export package, victim/child identity protection, offence catalogue`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P22: three features that decide whether a police officer or a government buyer takes this seriously.

A. Money-trail tracer (server/src/money/). Today [R]: transaction anomaly detection is a global z-score/IQR over the whole case (the docstring says "per-account" but it is not) and nothing follows money. Build: (1) time-respecting path search from a victim account to cash-out points (SQL recursive CTE with strictly increasing timestamps, depth <= 8, top-K by amount, with an amount-conservation heuristic) returning ranked trails with per-hop evidence ids; (2) an explainable mule-suspicion score from configurable rules: fan-in and fan-out counts, pass-through ratio (out/in within 24 h), dwell time, new-account velocity, round-amount ratio, just-below-threshold structuring (thresholds configurable, not hard-coded), night activity, dormant-to-active jump, turnover vs declared income when supplied, shared VPA/device/IP across accounts when present; each score lists the rules that fired; (3) a UPI-handle graph and cash-out point summary; (4) an "account watch/freeze request list" export (CSV + a letter template with placeholders for the bank nodal officer; counsel reviews the wording). Everything is an investigative lead, labelled as such. [?: mule accounts are a stated national priority for cyber-fraud units; validate typologies with real investigators.]

B. Court-ready export package (server/src/export/) replacing the stub createCaseExport, which only inserts a row [R]. [V] Under the Bharatiya Sakshya Adhiniyam 2023, Section 63 replaced Section 65B from 1 July 2024; Section 63(4) needs a certificate in the Schedule: Part A (by the party) discloses the electronic record's hash value, Part B is by an expert; in May 2026 the Supreme Court upheld the provision (Pune Bar Association v. Union of India) and said Part B need not be signed only by an examiner notified under Section 79A IT Act. Build: a ZIP with manifest.json (every file, SHA-256 and SHA-512, ledger references, chain-of-custody timeline from audit + ledger), the original evidence files or a subset chosen by filters, a PDF report, pre-filled Part A and Part B certificate drafts with blanks for signatures (statutory wording comes ONLY from the official Schedule text that legal counsel places in server/src/export/templates/ - do not invent or paraphrase wording), an Ed25519 signature over the manifest, a verification page/CLI that recomputes every hash offline, and a QR code linking to the verification endpoint. The manifest hash is anchored on the ledger (P10). Exports need case:export (SUPERVISOR approval and step-up MFA for SENSITIVE/RESTRICTED cases), are watermarked with exporter and time, and are audited.

C. Sensitive-subject protection. [V] BNS s.72 makes printing or publishing the identity of a victim of offences under BNS ss.64-71 punishable, with exceptions by or under written order of the station in-charge or the investigating officer acting in good faith, by the victim's written authorisation, or (for a dead, child or unsound-minded victim) by next of kin only to a recognised welfare institution's head. [V] JJ Act 2015 s.74(1) bars identifying a child in conflict with law, in need of care and protection, or a child victim/witness in reports; s.74(2) says the Police shall not disclose any record of the child for a character certificate or otherwise in a pending or closed/disposed case. [V] A Supreme Court judgment of 7 May 2024 on police history sheets (surfaced in search; counsel to confirm) says no details of minor relatives should be recorded unless there is evidence they sheltered the offender, and that s.74 should be followed even for internal police documents. These laws target publication/disclosure, so internal masking is a defensive design choice: build it, and have counsel confirm the scope. Build: PersonCase.sensitivity (NONE | VICTIM_SEXUAL_OFFENCE | CHILD_IN_CONFLICT | CHILD_VICTIM_WITNESS) and Person.isMinor, suggested automatically from offence sections and DOB but confirmed by the officer; masking (initials/alias token) in every API response, graph label, search hit, RAG answer, export and notification unless the caller holds person:viewSensitive AND a logged unmask reason (station in-charge / investigating officer order recorded); minors are excluded from automatic family/associate edges and from cross-case search once a case is disposed; unmasking is audited, step-up MFA, and alerts the supervisor.

D. Offence catalogue: OffenceSection(id, code, act: BNS | BNSS | IPC | SPECIAL, title, ipcEquivalent, category, isSexualOffence, isHeinous, severityWeight) plus a loader script that imports a CSV the legal team places in server/data/offences/ (do NOT invent legal content; ship the schema, loader, validation and a picker API only). Case.offenseType becomes a relation to sections; the zone-risk severity weights come from this table.

Acceptance: tests - trail search returns time-respecting paths only; mule score lists fired rules; export verification passes offline and fails after a byte flip; no unmasked sensitive identity appears in any API/graph/RAG/export test fixture unless the unmask flow ran; minors never receive automatic edges.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(case): money-trail tracer, BSA s.63 export package, victim/child identity protection, offence catalogue". Do not push. Do not start the next prompt.
~~~

---

## P23 — Frontend I: real workspace, no mock data

Commit: `feat(client): permission-aware case workspace, evidence upload, people, graph, map, ledger on real data`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P23: make the client work against the real API. Evidence [R]:
- graph/page.tsx uses MOCK_CASE_ID = "cm0y12xyz0000abc123456789" for every visit; people/page.tsx is the string "Coming in a later prompt".
- cases/[caseId]/page.tsx: entity-resolution candidates are fetched with ?status=PENDING and no case filter; the side-by-side view is a "mock placeholder"; the upload mutation appends several `file` fields (backend takes one) and never sends the required sourceType, so every upload fails validation.
- ledger/page.tsx does `txs = data?.data || []`, but the API returns {data: {transactions, chainStatus}}, so `.map` throws. lib/permissions.ts duplicates the server policy (and is already out of sync). Most fetches use relative /api/... paths that only worked for three prefixes (fixed in P03).
Build (features/<domain>/ folders, every file < 400 lines, TanStack Query for data, openapi-fetch typed client generated from the server spec):
1. One API layer: typed client, error normalisation (401 -> login, 403 -> permission screen, MFA_REQUIRED -> MFA prompt), request-id display on errors. Delete lib/permissions.ts; a useCan(resource, action, caseId?) hook reads GET /api/me/permissions (P04) and gates buttons/routes.
2. Pages: Cases list (filters, cursor pagination, classification badges); Case workspace with tabs Overview | Evidence | People | Graph | Timeline | Map | Calls | Money | Ask (chat) | Review (ER + faces) | Exports | Audit (case-scoped) | Notes (P18 memory). Tabs are permission-aware and lazy.
3. Evidence tab: multi-file drag-and-drop, per-file progress and the stage timeline from GET /api/evidence/:id/timeline, sourceType suggestions the officer confirms, import preview + commit wizard (P11) with the mapping wizard for unknown formats, duplicate and quarantine states.
4. People page: search, person profile (aliases, identifiers, cases in scope, assets, associates, merge history), masked-field component with the unmask-request flow (P22).
5. Graph page: case selector over real cases and typed data hooks for the P15/P16 endpoints. The visual design and interactions are built in U3, so keep this minimal (a working, unstyled canvas).
6. Map, Ledger and Security pages: typed data hooks and minimal working pages (the visuals are built in U4 for the map and U6 for security/audit/ledger; fix the ledger response-shape crash now). Admin (users with invites/expiry/roles/stations, break-glass approvals) and Settings (MFA enrolment, sessions) are built here.
7. Remove every mock, placeholder and hard-coded id; each empty state explains what to do next.
Tests: Vitest/RTL for hooks and permission gating; a Playwright smoke suite against a test server with a stub session (login redirect, case list, upload flow, permission-hidden actions).

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(client): permission-aware case workspace, evidence upload, people, graph, map, ledger on real data". Do not push. Do not start the next prompt.
~~~

---

## P24 — Frontend II: viewers, review workflows, chat with citations, Hindi UI

Commit: `feat(client): evidence viewers, ER and face review, cited chat, CDR and money views, i18n (en/hi)`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P24: the interfaces investigators actually work in. Build (features/<domain>/, files < 400 lines):
1. Evidence viewing is built in U5 on top of the X2 secure viewer: do NOT build a separate viewer here; only expose the data hooks it needs (citations, offsets, face boxes, EXIF).
2. Review workflows: entity-resolution side-by-side (name variants and transliterations, secondary signals, evidence snippets, scores with the explanation payload, confirm/reject with a reason, merge history and undo for supervisors); face review (probe vs candidate, quality badges, calibrated tier or UNCALIBRATED, restored badge, cluster naming, "investigative lead only" banner); graph-write approval cards showing exactly what will be written, to which case, from what reasoning.
3. Ask tab (agent chat): streams stage events over SSE (retrieving, grading, refining, answering), renders answers with clickable citations [C1] (opens the viewer at the page and highlights the span) and graph facts [G1] (focuses the graph), shows the CRAG grade/trace and a "not found in evidence" state, clarification chips for ambiguous names, file/image/CSV attachment through the P08 intake, thread list from P18, and a "save as note/fact" action that creates a PROPOSED fact.
4. CDR workspace (P21): filters, common-number table, tower-dump form (warrant status shown), location trail on the map (deck.gl) with sector wedges labelled "coverage area", IMEI/IMSI swap timeline, heatmap. Money workspace (P22): trail explorer, mule-score table with fired rules, UPI-handle graph, export of the watch list.
5. Exports: request/approve flow, progress, download, an in-app verification page for the signed package.
6. i18n with next-intl (verify compatibility with Next 16 before adopting; otherwise use another maintained library): en and hi, Hindi UI strings reviewed by a native speaker (leave TODO markers for gu/mr); dates in IST with dd/MM/yyyy; numbers in the lakh/crore grouping option; Devanagari input works in every search box; fonts that render Indic scripts. Accessibility: keyboard navigation, ARIA labels, contrast checks [?: check the current GIGW guidance for Indian government sites].
7. Error boundaries, skeletons, offline banner; no PII in client logs, analytics or URLs (case ids only).
Tests: component tests for masked fields, citation rendering and permission gating; Playwright flows for review and chat with a fake SSE server.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(client): evidence viewers, ER and face review, cited chat, CDR and money views, i18n (en/hi)". Do not push. Do not start the next prompt.
~~~

---

## P25 — Observability, retention, backups

Commit: `feat(ops): OpenTelemetry, metrics, retention and legal hold, erasure workflow, backup and restore drills`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P25: operations. Regulatory anchors [V]: CERT-In's 2022 directions - report specified incidents within 6 hours, keep ICT logs for a rolling 180 days within Indian jurisdiction, sync clocks to NIC/NPL NTP servers; DPDP Rules 2025 (notified 13 Nov 2025; Rules 5-16 effective 13 May 2027) - Rule 6 baseline safeguards (encryption/masking/tokenisation, access control, logging and monitoring, backups, one-year log retention) and breach reporting to the Board with a detailed report within 72 hours. Whether and how these apply to a police deployment (state exemptions exist in the Act) is for counsel: build to the stricter standard.
Build:
1. Telemetry: pino JSON logs (from P06), OpenTelemetry (@opentelemetry/sdk-node) traces with traceparent propagated through Express, Inngest steps and the Python services, Prometheus metrics on a protected /metrics (request latency, queue depth, pipeline stage durations/failures, LLM latency/cost/tokens, vector/graph query times, ledger lag, audit-chain verification status), Grafana dashboard JSON and alert rules (pipeline stuck, reconciler failures, chain verify failed, MFA bypass attempts, error-rate SLOs).
2. Retention and legal hold: Case.legalHold, RetentionPolicy(category, days, action), an Inngest retention job that only ever acts on eligible closed cases and never on legal hold or audit rows younger than AUDIT_RETENTION_DAYS; dry-run mode with a report.
3. Court-ordered erasure workflow: request -> dual approval (SUPERVISOR + ADMIN, step-up MFA) -> erase across Postgres (tombstone rows keep hashes), object store (versions included), vectors (P07 delete API), graph (projector removes), memory (P18), face vectors; produces an erasure certificate anchored on the ledger; audit keeps the hashes.
4. Backups and recovery: scripts and docs for Postgres base backup + WAL/PITR, Neo4j dump, object-store versioning and object lock, ledger DB, immudb if used; a scripted restore drill that restores into a scratch environment and runs the audit-chain and ledger verification; RPO/RTO targets documented.
5. Load and resilience tests (k6): upload burst, 200k-row import, RAG queries, graph analytics; rate-limit and circuit-breaker behaviour; a chaos test that kills Inngest/Neo4j/Pinecone mid-pipeline and proves recovery without duplicates.
6. Runbooks in docs/runbooks/: incident response with the CERT-In 6-hour clock, breach handling with the DPDP 72-hour report, key rotation (session secret, service keys, ledger signing key), NTP/chrony configuration to NIC/NPL servers, disk-full and queue-stuck procedures.
Acceptance: dashboards render from the compose stack; the restore drill passes in CI against small data; the erasure workflow test proves nothing remains in any store except tombstones and hashes.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(ops): OpenTelemetry, metrics, retention and legal hold, erasure workflow, backup and restore drills". Do not push. Do not start the next prompt.
~~~

---

## P26 — Production packaging and compliance pack

Commit: `chore(release): production images, compose.prod with TLS and network isolation, CI with integration tests, compliance pack`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK P26: ship it. Today [R]: compose runs `bun install ... bun run dev` inside containers with hard-coded secrets and every port published; there is no server or client Dockerfile; CI has no integration job.
Build:
1. Dockerfiles: server (multi-stage, `bun build`, non-root, read-only root filesystem, healthcheck), client (Next standalone output), the four Python services and ledger-service (pinned dependencies, weights baked in, non-root, no compilers in the final image), all pinned by digest; .dockerignore files.
2. compose.prod.yml: internal networks (frontend, backend, data), only the reverse proxy publishes 443; Caddy or Traefik with TLS 1.2+, HSTS, request size limits, optional mTLS between services; secrets via Docker secrets/files (env *_FILE support in env.ts); resource limits; restart policies; separate DB users (app, ledger, audit-append-only, read-only reporting); clamd, chrony, MinIO, pgvector Postgres, Neo4j, self-hosted Inngest (`inngest start` with event and signing keys, Postgres/Redis per its docs [?: verify current flags]), optional immudb; profiles for topologies A/B/C from P20.
3. CI (GitHub Actions): jobs for lint/typecheck/unit, Python pytest, client build + Playwright smoke, an integration job with service containers (pgvector Postgres, Neo4j, MinIO, clamd) running the pipeline end to end with fake providers, SBOM (syft), image scan (trivy), dependency audit, secret scan (gitleaks), the file-size guard, and a job that fails when docs/rbac-matrix.md or the OpenAPI spec is stale. Dependency policy: prefer exceljs over the stale `xlsx` npm package (0.18.5) [?: check its advisories]; pin the Better Auth, Prisma and Pinecone majors.
4. Release: semantic versions, CHANGELOG, migration runbook (`prisma migrate deploy`, graph constraints, vector provisioning, ledger key generation, bootstrap-admin), zero-downtime notes, rollback steps.
5. Compliance pack in docs/compliance/: control mapping to CERT-In 2022 directions and DPDP Rules 2025 Rule 6/7 [V], an OWASP LLM Top 10 + Agentic Top 10 (incl. ASI06 memory poisoning [V]) threat model with the mitigations already in the code (link the files), a STRIDE data-flow diagram showing every network hop and every external call (none in the airgapped profile), a VAPT-readiness checklist, an admin guide, and an inspector quick-start in English and Hindi. [?: STQC / empanelled-auditor requirements: list what a buyer will ask for and mark unknowns for the maintainers.]
6. First-run experience: `docker compose -f compose.prod.yml --profile onprem up` on an empty host, then `bun run bootstrap:admin` -> an operator can sign in and upload a real CDR and an FIR PDF end to end with no seed data.
Acceptance: images build; the prod compose config validates; the integration CI job passes; a fresh clone follows README-DEPLOY.md to a working stack.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "chore(release): production images, compose.prod with TLS and network isolation, CI with integration tests, compliance pack". Do not push. Do not start the next prompt.
~~~

---



---

# Insider-threat track (X1–X3)

Run X1 after P10, X2 after P12, X3 after P22. They extend P04 (case access, break-glass), P06 (audit, alerts), P08 (evidence endpoints), P10 (ledger).

## X1 — Need-to-know engine: originator control, blind hits, access requests

Commit: `feat(access): originator-controlled access requests, progressive disclosure, blind-hit search, policy-resolved approvers`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK X1: no inspector may see or take evidence just because the system holds it. Build the need-to-know engine.

Why (research; [V] = confirmed by a web search, see Appendix C):
- [V] Real insider cases: a constable ran >20,000 searches over 16 months on a national police database for an organised-crime group; a Dutch ex-officer ran >28,000 searches over 4 years because his access was never revoked after a transfer; a Met officer looked up his cousin's £34m money-laundering probe; a US officer ran a plate number after a text request. Patterns to design against: volume, lingering access, relatives, "favour" look-ups. Most were found late and from the outside.
- [V] ORCON / third-party rule: the ORIGINATOR keeps control of further dissemination; requests and decisions are documented electronically and reviewed within set times (US ICPG 710.1: 3 days, up to 7 with justification). Critique ("ORCON creep"): absolute originator control blocks oversight, so auditors and supervisors need an independent path.
- [V] NCIC hit confirmation: a hit is not a basis for action until the ORIGINATING agency confirms it; urgent = 10 minutes, routine = 1 hour; the originator must be reachable 24x7; no reply -> second request -> escalation.
- [V] JIT/approval design: risk-tiered routing (auto-approve routine, human for sensitive); approval fatigue produces rubber-stamping; the requester must never be the approver and that must be enforced technically; break-glass must be predefined, time-bound, monitored, never left standing.
- The owner's draft (inspector downloads only own uploads; asks the originating station for others' files; "an active inspector there approves"; multi-file requests) is adopted in spirit, NOT literally: "any active inspector approves" is the weakest link (a friend, or the rogue himself), so approvers are resolved by policy; downloading own uploads is still controlled; view-first replaces download-first.

Build (server/src/access/, files < 400 lines; migrations; docs/need-to-know.md):
1. Disclosure ladder for anything outside the caller's assigned cases: L0 blind hit (exists: count, originating station, offence category, year range; NO names, numbers or text) -> L1 identity metadata (alias/initials, case number) -> L2 VIEW in the secure viewer (X2) -> L3 DOWNLOAD. Each step needs a grant (L0 needs only a purpose code and budget).
2. Search discipline: every search must reference an assigned case or a PreliminaryInquiry(id, userId, reason, expiresAt <= 7 days, visible to the supervisor). Free-floating global search is removed. Cross-scope search (POST /api/search/cross-scope) returns only L0 blind hits; per-user daily budget; purpose code required; RESTRICTED cases are excluded unless BLIND_HIT_INCLUDE_RESTRICTED=true; the response carries a Request-access action and the originating station's duty-desk contact.
3. Data model: AccessRequest(id, requesterId, linkedCaseId (requester's own case, required), purposeCode, justification, urgency ROUTINE|URGENT, status, requestedAt, slaDueAt, decidedAt), AccessRequestItem(requestId, evidenceFileId, requestedLevel VIEW|DOWNLOAD, status, decidedById, decisionReason), ApprovalStep(requestId, approverId, decision, at, mfaVerifiedAt), AccessGrant(id, userId, evidenceFileId or caseId, level, expiresAt, revokedAt, maxViews, maxDownloads, watermarkProfile, requestId). Grants are per file, time-boxed (defaults 72 h VIEW, 24 h DOWNLOAD; configurable maxima), revocable by the owner, a supervisor or the audit cell, and enforced through P04's resolveCaseAccess (`via: grant`).
4. Approver policy engine: resolveApprovers(request) = the case owner and co-investigators for same-station requests; otherwise the ORIGINATING station's SUPERVISOR set. Always exclude the requester and, when excludeRequesterChain=true, anyone in the requester's reporting chain. Two distinct approvers (at least one SUPERVISOR) for RESTRICTED cases, DOWNLOAD of SENSITIVE evidence, or when the requester has an open insider alert (P06/X3; the alert itself is hidden from the approvers). Risk-tiered auto-approval only for VIEW of ROUTINE evidence on a case linked to the requester's assigned case within the same district, always with a notification. Approvals need step-up MFA (P05). Approver identities are visible to the audit cell.
5. Multi-file requests: one request, many items, per-item decisions (approve / deny / approve-as-VIEW-only), comments, "request more info" loop, requester cart API, idempotent submission, withdraw.
6. Urgency: URGENT requests page the originating duty desk and supervisor (in-app SSE, email/SMS webhooks); SLA default 10 min URGENT / 60 min ROUTINE (configurable, modelled on NCIC hit confirmation); no answer -> automatic second notice -> escalation to the next supervisor -> the requester may invoke break-glass (P04): VIEW-only for <= 4 h, immediate alerts to the originating supervisor and the audit cell, mandatory post-hoc review within 24 h else auto-flag.
7. Notifications go to a GROUP (owner + supervisor + duty desk), never to the owner alone (the owner may be the leak); RESTRICTED-case notices go to supervisors only.
8. Enforcement everywhere: evidence, graph, semantic search, RAG, face search, exports and CDR endpoints resolve access through one function resolveEvidenceAccess(user, evidenceId, level). Cross-station evidence never appears in retrieval results unless a grant covers it: build the retrieval filter as (accessible case ids) plus (granted evidence ids). Update P08's download/preview endpoints to require it.
9. API (all audited, decisions anchored on the ledger as decision hashes): POST /api/inquiries; POST /api/search/cross-scope; POST /api/access-requests; GET /api/access-requests?box=mine|inbox|audit; POST /api/access-requests/:id/items/:itemId/decide; POST /api/access-requests/:id/withdraw; GET /api/access-grants/mine; DELETE /api/access-grants/:id.
10. Tests (table-driven): the requester can never approve; the requester's chain is excluded; two-approver paths; auto-approval boundaries; expiry and revoke; blind hits never leak forbidden fields; RESTRICTED hidden; URGENT escalation timeline; break-glass alerts; grants change RAG/graph/semantic results; search budgets; an INSPECTOR without a grant gets 403/empty on every evidence route.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(access): originator-controlled access requests, progressive disclosure, blind-hit search, policy-resolved approvers". Do not push. Do not start the next prompt.
~~~

---

## X2 — Leak deterrence: secure viewer, watermarks, tripwires, budgets

Commit: `feat(dlp): view-first secure viewer, dynamic and forensic watermarks, download budgets, tripwire records, network fencing`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK X2: an authorised insider can still photograph a screen. You cannot prevent that; you can shrink what leaves, make every copy attributable, and catch snooping early. Build the deterrence and detection layer.

Research basis:
- [V] Forensic watermarking embeds a per-recipient identifier so a leaked copy identifies whose copy it was; it DETERS and ATTRIBUTES, it does not prevent. Vendors claim marks survive screenshots and printouts, but published work shows invisible image watermarks can be removed by regeneration attacks, so treat marks as evidence for an investigation, never as proof. [V] Dynamic visible watermarks (name, email, IP overlaid at view time) create instant accountability.
- [V] CISA-side commentary recommends deception technology (honeytokens) plus behavioural analytics to catch data gathering and exfiltration; the incident cases in X1 involved tens of thousands of searches that nobody flagged.

Build (server/src/dlp/ + the document service for rendering; files < 400 lines):
1. Secure viewer service: evidence is rendered SERVER-SIDE into page/tile rasters (PDF pages and images via the document service /render, tables as rendered HTML-to-image) and streamed through single-use viewer tokens (60 s TTL, bound to session, IP hash and user-agent, Cache-Control: no-store). No object-store URLs, no original bytes and, unless the grant includes text, no text layer reach the browser. Each raster carries a DYNAMIC visible watermark (full name, badge/ID, station, timestamp, short session id, IP hash) tiled diagonally at low opacity plus a corner stamp. RESTRICTED evidence: 5-minute idle timeout and blur-on-focus-loss. UI-side deterrents (print CSS off, context menu off, blur when the tab is hidden) are documented as deterrents only. Supersedes the P08 preview/download URLs.
2. Forensic (invisible) watermark: embed a short payload (HMAC-derived id for user + session + evidence + time) into rasters and into downloaded working copies with an open-source library chosen after checking its licence [?: candidates include invisible-watermark and blind_watermark; verify licences and measure]. Provide `bun run watermark:trace <file>` (and an auditor-only upload page) that returns candidate user/session with a confidence score. Test robustness (PNG -> JPEG q70, 50% resize, screenshot-like blur) and document the measured limits. NEVER alter the stored original: watermarked copies are labelled working copies, and Section 63 packages (P22) contain the untouched original plus its hash.
3. Download policy: DOWNLOAD needs a DOWNLOAD grant (X1). Downloading an evidence file the same user uploaded is allowed for ROUTINE cases but still watermarked, budgeted and audited; for SENSITIVE/RESTRICTED it needs a supervisor approval. Per-user daily/weekly budgets (files, MB) with role defaults; exceeding a budget forces step-up MFA and raises an alert. Every delivery writes DownloadReceipt(userId, evidenceFileId, deliveredSha256, watermarkId, at), anchored on the ledger (hash only).
4. Tripwires: TripwireRecord flag on Case/Person/Phone/BankAccount/Vehicle/EvidenceFile, created by the audit cell through POST /api/tripwires from a template library of realistic-looking SYNTHETIC entities (never real people), distributed per station, excluded from analytics, maps, exports and RAG by a central scope helper. Any read, search hit or view of a tripwire by a non-auditor raises an immediate silent HIGH SecurityAlert visible only to the audit cell. A health check proves tripwires are excluded from analytics; rotation and hit statistics in the API. These are security controls, not demo data. [? confirm with counsel that seeding synthetic decoys in a live police system is permitted]
5. Volume and pattern guards that feed X3: per-user counters (searches, views, downloads per hour/day), distinct-entity counts, sequential-enumeration detection (incrementing phone numbers or plates), lookups outside assigned cases (blocked in X1, counted here).
6. Network and device fencing: ACCESS_ALLOWED_CIDRS per role/classification, registered devices bound to the user's WebAuthn credential (P05), optional mTLS client-certificate header from the reverse proxy (P26). RESTRICTED evidence only from allow-listed networks and registered devices; violations are denied and alerted.
7. UI contract for U5: viewer session API returning tile URLs, watermark profile, remaining views, expiry; download request API returning a signed ZIP with manifest.
Tests: the viewer never returns original bytes or object-store URLs; tokens are single-use and bound; watermark text is present in rendered output; invisible mark decodes after JPEG q70 + 50% resize on the test set (record the success rate); budgets enforced; tripwire alert fires silently and never reaches the subject or the case owner; own-upload rules; network fence.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(dlp): view-first secure viewer, dynamic and forensic watermarks, download budgets, tripwire records, network fencing". Do not push. Do not start the next prompt.
~~~

---

## X3 — Insider-risk engine, conflict-of-interest, access lifecycle, review queue

Commit: `feat(insider): risk scoring, conflict-of-interest matching, joiner-mover-leaver lifecycle, random review queue, silent watch and insider cases`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK X3: a system-level insider-threat program (not just rules). [V] The SEI/CERT Common Sense Guide and CISA's Insider Threat Mitigation Guide describe separation of duties and least privilege, monitoring of privileged users, controls against unauthorised exfiltration, and a formal program that defines, detects, assesses and manages risk. Evidence from the incident cases (X1): access lingered after a transfer, huge search volumes went unflagged, a relative's case was looked up, favour look-ups were made on request. P06 only has a basic alerting cron.
Build (server/src/insider/, files < 400 lines):
1. Risk engine (Inngest every 5 minutes and on events): per-user features - searches/views/downloads vs a peer baseline (role + station), distinct entities per hour, look-ups without case linkage, unassigned-case attempts, off-hours use, blind-hit budget use, denied-request ratio, sequential enumeration, approval behaviour (approve-all rates, decisions faster than N seconds, approving requesters who hold alerts), tripwire hits, watermark-trace matches, failed MFA, new device/IP. Robust statistics (median/MAD) plus configurable rules; output UserRiskScore(userId, score, band, factors Json, computedAt) with a human-readable explanation. False-positive controls: supervisor-declared operation surges, decay, appeal note. Scores are visible only to the audit cell.
2. Conflict of interest (design choice [?], validate with counsel): ConflictDeclaration(userId, kind RELATIVE | ASSOCIATE | FORMER_COLLEAGUE | OTHER, identifierHash, declaredAt, verifiedById) where identifierHash is an HMAC-SHA256 (secret pepper in the KMS seam) of a normalised identifier (name+DOB, phone E.164, vehicle plate). The matcher compares HMACs of identifiers in cases, evidence and searches the user touches and raises COI alerts and blocks assignment, WITHOUT ever exposing the declared data. Yearly re-declaration prompts; supervisors and the audit cell can add verified declarations.
3. Joiner-mover-leaver lifecycle: a signed webhook POST /api/admin/personnel-events (transfer, promotion, suspension, clearance lost, retirement) automatically revokes assignments, grants, sessions and device registrations and opens a 24 h recertification for movers; a quarterly recertification campaign where supervisors attest their team's assignments (unattested = suspended); dormant accounts auto-disable after N days; an "orphaned access" report. (The Dutch case is exactly this failure.)
4. Random review queue: each week sample X% of sensitive views, downloads, blind-hit searches and break-glass uses (stratified by risk), assign them to a supervisor OUTSIDE the subject's reporting chain, require a verdict (LEGITIMATE | QUESTIONABLE | ESCALATE) with a reason; track reviewer skips and rubber-stamping; verdicts feed the risk score.
5. Approval-integrity analytics for X1: rubber-stamp detection, unusually frequent requester-approver pairs (collusion), off-hours approvals, approvals for requesters with alerts.
6. Insider case workflow: InsiderCase(id, subjectId, openedById, status, silentWatch, restrictions, timeline, findings) reachable only with a dedicated permission `insider:manage` held by the audit cell (do not add a role unless P04's model needs it). Silent watch = enhanced logging (every read recorded with request context) without notifying the subject in-app. Restrictions (export freeze, viewer-only mode, account suspension) need two approvals from the audit cell/senior supervisors, are time-boxed and audited. A signed, ledger-anchored hand-off packet (audit trail excerpt with hashes) for departmental vigilance or prosecution; legal hold on the subject's audit trail. Insert counsel-supplied policy text as a placeholder file.
7. Monitoring notice: users acknowledge a monitoring notice at login (text supplied by counsel), stored with timestamp; purpose limitation and retention for risk data documented in docs/insider-threat-program.md (align its structure with define / detect / assess / manage).
8. API for U6: org risk heatmap, alerts by type, top-risk users (audit cell only), tripwire stats, review-queue KPIs, approver-quality metrics.
Tests: risk factors fire on constructed audit histories (including the 20k-searches and stale-access scenarios); COI matching never reveals the declared identifier; a mover loses access within one job run; review sampling excludes the subject's chain; silent watch never emits a notification to the subject; restrictions need two approvals.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(insider): risk scoring, conflict-of-interest matching, joiner-mover-leaver lifecycle, random review queue, silent watch and insider cases". Do not push. Do not start the next prompt.
~~~

---

# UI track (U1–U8)

What the current client looks like [R]: a default shadcn zinc/sky theme; a plain sidebar with no top bar; `app/page.tsx` is only a theme toggle (no dashboard); the graph is a bare reagraph canvas with random hue colours and "Entity/Phone/Account" placeholder nodes; the map is Google Maps + a deck.gl H3 layer that needs `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY` (an external service, unusable air-gapped) with a fixed New Delhi centre; the audit page is a plain table with a stale action filter and no integrity/anomaly view; the "evidence section" is only a pre-upload file list grouped by extension (no vault, viewer or custody timeline). Everything outside shadcn is ~3,000 lines, so this is close to a clean slate. Run U1 right after P03; U2–U8 after their backends (P15/P16 graph, P21 map data, P08/X2 evidence, P06/X3 audit).

Libraries checked on npm this session [V]: reagraph 4.32.0 (Apache-2.0; WebGL; path finding, lasso, expand/collapse, clustering, radial menu, light/dark themes), sigma 3.0.3 + graphology 0.26.0 (MIT; WebGL for large graphs, Louvain/ForceAtlas2 packages), cytoscape 3.34.3 and @antv/g6 5.1.1 (MIT; built-in graph algorithms), maplibre-gl 6.10.0, deck.gl 9.4.0, pmtiles 4.5.0, motion 13.4.0, @tanstack/react-virtual 3.14, pdfjs-dist 6.3 (Apache-2.0), h3-js 4.5. [V] Protomaps basemaps: PMTiles built from OpenStreetMap (ODbL, attribute OSM), MapLibre styles in light/dark/white/black/grayscale themes, fonts and sprites must also be self-hosted; deck.gl works over MapLibre through MapboxOverlay.

## U1 — "Sentinel" design system and application shell

Commit: `feat(ui): Sentinel design system, dark-first theme, app shell with command bar, notifications and classification banner`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK U1: first impressions decide demos and procurement. Give the product a distinctive, sober, high-density "operations console" identity. If a ui-ux-pro-max or frontend-design skill exists in .agents/skills, read it first; otherwise proceed. Current state: default shadcn zinc/sky tokens, a sidebar with no header, app/page.tsx is a bare theme toggle.
Build (client/, files < 400 lines):
1. Tokens in app/globals.css (Tailwind v4 @theme, OKLCH): dark-first ink/navy surfaces with layered elevation and 1px inner highlights; accents - signal cyan (primary), amber (attention), crimson (threat), emerald (verified/integrity), violet (intelligence/communities); a paper-white light theme for printing and court. Semantic tokens for evidence types, risk bands, classification levels (ROUTINE/SENSITIVE/RESTRICTED) and graph communities using a colour-blind-safe palette (Okabe-Ito based). WCAG 2.2 AA contrast checked in a test that computes the ratios.
2. Typography: self-hosted fonts through next/font/local (no network at build or run time): a clean UI sans, a monospace with tabular figures for hashes and numbers, and Noto Sans Devanagari for Hindi. Type scale, tabular numerals, comfortable/compact density toggle persisted per user.
3. Shell: collapsible left nav rail (icons + labels, role-aware from useCan), a top command bar with a global command palette (cmdk, Ctrl/Cmd+K: jump to case/person/page, run quick actions), case switcher, notification bell (SSE-fed inbox for access requests, approvals, alerts), user menu (MFA status, session countdown, language, density, theme), and a slim classification banner ("OFFICIAL - SENSITIVE" text configurable, colour by the highest classification on screen). A keyboard-shortcuts overlay on "?". Breadcrumbs. A visible SANDBOX ribbon when APP_ENV=sandbox.
4. Components in components/sentinel/ (typed, documented in a dev-only route app/(dev)/design excluded from production builds): StatCard with sparkline, StatusPill, RiskChip, ClassificationBadge, HashBadge (truncated monospace, copy, verify state), CustodyTimeline, SectionHeader, EmptyState with inline SVG illustrations and a next-step action, Kbd, FilterBar with chips and saved views, DataTable (TanStack Table + @tanstack/react-virtual, column visibility, sticky header, row selection, density), Drawer/Sheet, MaskedField (blur + request-unmask), AvatarStack, Skeletons, Toasts (sonner) with consistent tone.
5. Motion with the `motion` library: page transitions, list reordering, number tickers, drawer springs; every animation 150-250 ms and disabled under prefers-reduced-motion.
6. Chart defaults: Recharts styled by tokens (line, bar, heatmap grid, sparklines); no gradients that reduce contrast.
7. Branding slot (logo/wordmark component) with a note: check the rules for using government emblems before adding any [?]. i18n-ready strings (P24 wires next-intl).
8. Replace the default landing page with a redirect to the role-aware home (U2). Remove the unused ModeToggle page.
Acceptance: Lighthouse accessibility >= 95 on the shell; keyboard-only navigation works for nav, palette, drawers; component tests (RTL) for HashBadge, MaskedField, DataTable selection; Playwright screenshot baselines for light and dark shells.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(ui): Sentinel design system, dark-first theme, app shell with command bar, notifications and classification banner". Do not push. Do not start the next prompt.
~~~

---

## U2 — Role-aware command-center dashboards

Commit: `feat(ui): role-aware home dashboards on real data (inspector, supervisor, auditor, admin)`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK U2: the first screen after login. Use the U1 components; every number comes from a real, permission-scoped endpoint (empty states are designed, never faked).
Server: GET /api/dashboard/summary?scope=me|station|org (server/src/dashboard/, each query case-scoped through P04/X1, cached 30 s, audited as a read) returning role-specific widgets.
Client (app/(protected)/home/, features/dashboard/):
1. INSPECTOR: my open cases with evidence-readiness rings; evidence pipeline queue (processing / failed / needs review, with retry for supervisors); my pending access requests and grants expiring soon; review tasks (entity-resolution and face candidates awaiting me); group notices ("someone queried a case you own", from X1); recent activity; quick actions (new case, upload evidence, ask).
2. SUPERVISOR: approvals queue with SLA timers and urgency colouring, requester context (role, station, current grants, alerts hidden as per X1), team caseload and case ageing, exports awaiting approval, warrant requests, a station mini-map of recent incidents, approval-quality feedback for the supervisor's own decisions.
3. AUDIT (AUDIT_LOGGER): security posture - audit-chain status with the last verified time and last external checkpoint, alerts by severity, tripwire hits, review-queue completion, break-glass uses awaiting review; no case content.
4. ADMIN: users, pending/expiring invites, MFA adoption, system health (queue depth, provider status, vector/graph drift), backup/restore-drill status.
5. Every widget: skeleton, error and empty state, "last updated" stamp, drill-through links; keyboard accessible; responsive down to tablet.
Acceptance: a role/widget matrix test proves each role sees only its widgets and only its scope; empty database renders every widget's empty state; Playwright screenshots for the four roles.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(ui): role-aware home dashboards on real data (inspector, supervisor, auditor, admin)". Do not push. Do not start the next prompt.
~~~

---

## U3 — Knowledge Graph Studio

Commit: `feat(ui): knowledge graph studio - typed nodes and edges, time slider, expand, paths, communities, explain, export`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK U3: turn the bare graph into the product's showpiece and a real link-analysis tool. Today [R]: components/graph/network-view.tsx is a 216-line reagraph canvas, fixed 600 px high, random hue colours per community, placeholder nodes labelled "Entity/Phone/Account", no legend, filters, search, expansion or time control, and a person icon URL /api/evidence/download that does not exist.
Engine: keep reagraph (already installed; [V] WebGL, path finding, lasso, expand/collapse, clustering, radial menu, themes) behind a GraphEngine interface. Benchmark synthetic 5k / 20k / 50k-node graphs; if reagraph drops below 30 fps at the sizes you record, add a Sigma.js + graphology adapter (WebGL; graphology has Louvain/ForceAtlas2 packages) and pick the engine by size. Layout runs in a Web Worker. Do not use random colours: communities use the colour-blind-safe palette from U1.
Build (features/graph/, files < 400 lines; data from P15/P16 endpoints only):
1. Encodings: distinct node shapes/icons for Person, Phone, BankAccount, Vehicle, Location and Evidence; person avatar shows a face crop ONLY when the viewer's grant allows and the subject is not masked (P22), else initials; size by centrality; ring colour by community; edges by type (calls solid blue, thickness = call count; money green with flow direction and amount labels; ownership dashed; association dotted; predicted links as ghost edges labelled "inferred"); opacity/dash by confidence; unverified (agent-approved or single-source) relations visibly flagged.
2. Navigation: search with autocomplete (Devanagari and Latin, transliteration-aware), double-click to expand neighbours through the P16 neighbors tool with a cap and an "N more" super-node, focus mode (fade non-neighbours), lasso select, pin, path finder between two nodes (time-respecting option), minimap, zoom-to-fit, layout switcher (force, radial around selection, hierarchical, geographic when coordinates exist), keyboard shortcuts.
3. Time: a brush/slider over the case timeline that filters edges by occurredAt with play/pause replay of how the network formed.
4. Filters panel: edge types, min confidence, source evidence type, date range, community, "only verified", saved filter sets.
5. Inspector drawer (right): entity card, identifiers (masked per policy), timeline of events, the edge/evidence provenance with links that open the Vault viewer (U5) at the page/offset, confidence and the "why is this link here" explanation from stored reliability, actions (add note, create fact proposal, request access when the source evidence is outside the viewer's scope).
6. Analytics overlays: toggle centrality sizing, communities hulls, anomaly badges (call bursts, structuring), link-prediction ghost edges with score tooltips; "Explain this subgraph" button that sends the selected ids to the cited RAG endpoint (P17) and shows the answer with citations.
7. Snapshots: save/restore views (layout positions, filters, selection) as case notes; export PNG/SVG/PDF report and GraphML/CSV with a SHA-256 in the footer; every export audited.
8. States: skeleton graph, "no relationships yet - upload evidence" empty state, partial-load warnings, WebGL-unavailable fallback (ranked list + adjacency table). Responsive: on small screens show the list/inspector first.
Acceptance: interaction tests (RTL/Playwright) for search-focus, expand cap, path finding, filter, snapshot round-trip; a 20k-node fixture (generated in the test) stays interactive; no mock data anywhere; screenshots in dark and light.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(ui): knowledge graph studio - typed nodes and edges, time slider, expand, paths, communities, explain, export". Do not push. Do not start the next prompt.
~~~

---

## U4 — Geospatial command map

Commit: `feat(ui): self-hosted MapLibre + deck.gl command map with hex risk, incidents, call trails, tower sectors, time playback`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK U4: replace the Google-Maps dependency and make the map feel like a command centre. Today [R]: features/map/components/map-view.tsx uses @vis.gl/react-google-maps + GoogleMapsOverlay, needs NEXT_PUBLIC_GOOGLE_MAPS_API_KEY (an external service that cannot run air-gapped and leaks usage to a third party), hard-codes a New Delhi centre, and shows only H3 hexes in fixed red/amber/green.
Build (features/map/, files < 400 lines):
1. Basemap: maplibre-gl + deck.gl through MapboxOverlay ([V] the supported pattern). Self-host vector tiles as a PMTiles file (Protomaps basemap built from OpenStreetMap; [V] tiles are ODbL, so show OSM attribution; styles have dark/light/grayscale themes; fonts and sprites must be self-hosted too). Configuration: MAP_TILES_URL, MAP_STYLE, MAP_INITIAL_VIEW from the user's station jurisdiction (never a hard-coded city). A docs/map-tiles.md explains building/downloading the India extract and running fully offline. Remove all Google Maps packages and env vars. [? Check the rules on depicting India's international boundaries before shipping any basemap and provide a boundary-override layer.]
2. Layers: H3 hex risk with a smooth colour ramp and quantile-based legend (not fixed thresholds), optional 3D extrusion, and a sample-size/uncertainty hint per cell; incident points with clustering; police station and jurisdiction boundaries from admin-supplied GeoJSON; density heatmap; call/movement trails as animated TripsLayer from P21 locationTrail; tower sectors as azimuth wedges labelled "coverage area" (P21); hotspot layer with statistical significance where P-series provides it. Layer manager with toggles, opacity and a compact legend.
3. Time: scrubber and playback over incident/call time with speed control; date-range and offence-type filters; jurisdiction filter (P03).
4. Interaction: click a hex/cluster to open a side panel listing the cases in it that THIS user may see (masked per P22), with links; draw a polygon or circle to query cases or to prefill a tower-dump request (needs the P10 warrant); measure tool; place search (self-hosted geocoder or a gazetteer built from station data [?: evaluate Nominatim/Photon/Pelias]); "fit to jurisdiction"; coordinate display.
5. Copy and ethics: descriptive hotspot language ("recorded incidents"), never "predicted crime"; show data recency; a disclaimer that hexes reflect reporting patterns.
6. Performance: binary attribute buffers, GPU aggregation, tile-based loading of incidents, no more than one active WebGL context, graceful fallback when WebGL is missing (table view).
7. Snapshot export (PNG with attribution and a SHA-256 footer), audited.
Acceptance: the map renders with no external network calls (assert in a Playwright test with network blocked); layers toggle; time playback works; screenshot baselines; the H3 legend adapts to the data distribution.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(ui): self-hosted MapLibre + deck.gl command map with hex risk, incidents, call trails, tower sectors, time playback". Do not push. Do not start the next prompt.
~~~

---

## U5 — Evidence Vault (gallery, viewer, custody, access requests)

Commit: `feat(ui): evidence vault with grid/list/timeline, secure viewer, custody timeline, integrity verification and access-request cart`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK U5: today the evidence UI is only a pre-upload list grouped by file extension (features/evidence/components/categorized-file-list.tsx and file-uploader.tsx). Build a vault an investigator would enjoy using and an auditor would trust.
Build (features/evidence/, files < 400 lines):
1. Vault views: grid (thumbnails), list (virtualised DataTable), and a timeline (by upload/offence/document date); type chips, source-type chips, classification badges, processing rings (queued / processing / needs review / failed / complete), duplicate and quarantine states, quick filters and saved views, bulk select. Thumbnails come from server-generated, watermarked, masked previews (X2/P22), never from raw object URLs.
2. Upload experience: drag-and-drop zone with multi-file queue, per-file progress, real stage timeline (scan, anchor, analyse, extract, index, graph, faces) polled from GET /api/evidence/:id/timeline, source-type suggestion the officer confirms, import preview + commit wizard for CDR/bank files (P11) including the column-mapping wizard, and clear errors (type spoof, infected, duplicate).
3. Secure viewer (X2 contract): PDF/image/table rendering from viewer tiles with the dynamic watermark, page thumbnails, zoom, search and highlight of cited offsets (from RAG citations and graph provenance), OCR-text side panel, detected face boxes with quality and tier badges (P19), EXIF panel with a privacy notice, tables and import previews, a clear "view-only" chrome showing remaining views and expiry, and an "enhanced copy" toggle that is clearly badged and never the default. No download button unless the grant allows it; downloads go through the X2 receipt flow.
4. Custody and integrity: a custody timeline (uploaded, hashed, anchored, derived artefacts, views, downloads, exports) with HashBadge chips; a "Verify integrity" button (recompute and compare with the ledger, animated result: verified / mismatch), and a link to the ledger proof.
5. Access-request cart (X1): for cross-station hits and evidence outside the user's scope, add items to a cart (multi-select), choose VIEW or DOWNLOAD, link your own case, purpose code, justification, urgency; submit; track status with SLA timers; the resulting grant appears with its expiry and view budget. Blind-hit results render as locked cards with only L0 information and a Request-access action.
6. Detail drawer: metadata, hashes, classification, derived artefacts (OCR text, converted files) with their tool/version, extracted entities with offsets, linked people/accounts/phones (masked per policy), notes.
7. Empty/edge states designed for each: no evidence yet, processing failed with retry (supervisor), quarantined file, revoked grant, expired grant, permission denied with a Request-access CTA.
Acceptance: keyboard-accessible; virtualised lists stay smooth at 10k rows; tests for the cart flow, grant expiry UI, viewer chrome (no download control without a grant), integrity verification states; Playwright screenshots.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(ui): evidence vault with grid/list/timeline, secure viewer, custody timeline, integrity verification and access-request cart". Do not push. Do not start the next prompt.
~~~

---

## U6 — Security and Audit Center (with the approvals inbox)

Commit: `feat(ui): security and audit center - explorer, chain verification, alerts, user risk, approvals inbox, tripwires`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK U6: today the audit page (app/(protected)/admin/audit-log/page.tsx) is a plain table with a stale action filter (READ/CREATE/UPDATE/DELETE/NL_QUERY), a raw user-id box, "Next" enabled by a page-size guess and no integrity or anomaly view; the ledger page crashes on the response shape. Build the screen an auditor, a supervisor and a court will trust.
Build (features/security/, files < 400 lines; data from P06/P10/X1/X2/X3 endpoints):
1. Overview: chain-integrity card (verified through seq N, last verification time, last external checkpoint, one-click Verify), events per hour sparkline, denied vs allowed, alerts by severity, top accessed cases, top actors (audit cell only), break-glass and tripwire counters.
2. Audit explorer: filter chips (actor, action, outcome, case, resource, time range, IP, request id) with saved views; virtualised table with severity/outcome styling; a detail drawer with before/after diff, request context, the entryHash/prevHash chain link and a "verify this entry" proof view; live-tail mode over SSE; keyboard navigation; CSV/PDF export signed with a SHA-256 and itself audited.
3. Activity views: per-user timeline swimlanes, hour x weekday heatmap, and a case access ledger (who touched this case, when, why, under which grant/assignment).
4. Alerts and insider cases (X3): inbox with severity, status, assignee; alert detail with the explanation of factors; user risk profile with the score history and factor breakdown (audit cell only); insider-case workspace with silent-watch and restriction requests (two-approval flow), hand-off packet export; tripwire dashboard (distribution, hits, health).
5. Approvals inbox (X1) for supervisors/owners: pending requests with SLA countdowns and urgency colouring, requester context, per-item approve / deny / VIEW-only, comments, two-approver progress, expiring grants list with revoke, break-glass reviews awaiting verdict; approver-quality panel (latency, approval rate) for self-review.
6. Random-review queue (X3): assigned samples with the evidence of the access, verdict form, progress.
7. Ledger explorer: fix the crash; show anchored objects (evidence, checkpoints, exports, warrants) with proofs and verify buttons; chain status.
8. Access is permission-scoped: an INSPECTOR sees only their own access history; AUDIT_LOGGER never sees case content; ADMIN sees system-level items only.
Acceptance: RTL/Playwright tests for role scoping, verify flows (verified/mismatch states), approvals flow with the requester never able to approve, live-tail reconnect; screenshot baselines.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(ui): security and audit center - explorer, chain verification, alerts, user risk, approvals inbox, tripwires". Do not push. Do not start the next prompt.
~~~

---

## U7 — Cases workbench, Case 360, People 360, Case timeline

Commit: `feat(ui): cases workbench, case overview, people profiles and multi-source case timeline`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK U7: the everyday screens. Today [R]: cases/page.tsx is a card grid with generic badges (and lists every case), people/page.tsx is one placeholder line, cases/[caseId]/page.tsx mixes upload, ER and chat in a single scroll.
Build (features/cases/, features/people/, features/timeline/, files < 400 lines):
1. Cases workbench: table / board (by status) / timeline toggle; filters and saved views (my cases, my station, needs review, stale > N days, high severity, restricted), quick-add, priority and severity pills, evidence-readiness bar, owner avatars, classification lock, last activity, bulk actions permitted by role; keyboard shortcuts.
2. Case 360 overview: header (FIR no./year/station, offence sections from the P22 catalogue, classification, owners), key entities strip (top people, phones, accounts, vehicles with masking), open tasks and pending reviews, evidence and pipeline health, linked cases the user may see (blind-hit style), latest AI brief (cited, P17) with regenerate, and the case journal/notes (P18).
3. Case timeline (the investigator's favourite): a unified multi-source timeline with swimlanes (calls, transactions, evidence uploads, notes, decisions, locations), zoom levels (day/hour/minute), brushing that filters the graph and map, event cards with provenance, "gap" markers, export to a signed PDF. Data from P21/P22/P11 services; no mock events.
4. People 360: profile card (photo only when permitted, aliases and transliterations, identifiers masked per policy, sensitivity flags P22), relationship mini-graph, timeline, cases in scope, assets (phones with IMEI history, accounts, vehicles), face gallery with tiers (P19), merge history with undo for supervisors, and notes. A people index with search (Devanagari/Latin, phonetic) and filters.
5. Empty states and onboarding hints that tell an officer exactly what to do next ("Upload the FIR first; then the CDR").
Acceptance: keyboard-accessible tables; brush-to-filter works across timeline/graph/map (integration test); masked fields never reveal without the unmask flow; screenshot baselines.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(ui): cases workbench, case overview, people profiles and multi-source case timeline". Do not push. Do not start the next prompt.
~~~

---

## U8 — Polish, performance, accessibility and the demo path

Commit: `feat(ui): motion polish, designed error pages, a11y and performance budgets, visual regression suite, sandbox demo path`

~~~text
CONTEXT: CrimeNet (flat repo): /server (Bun, Express 5, Prisma 7 on Postgres, Neo4j, Pinecone, Inngest), /client (Next.js 16), /ner-service /face-recognition-service /document-enhancement-service (FastAPI), /ledger-service. Target: production use by Indian police on REAL uploaded data. Follow /AGENTS.md (traps + security invariants). Max 500 lines per source file. No mock/demo/dummy data in runtime code. Config only via server/src/env.ts. New routes need requireAuth + action-aware permission + case-access check + audit. Invalid/placeholder API keys are not bugs: inject fakes in tests. Tests must run offline.

TASK U8: the last 10% that makes it feel finished.
Build:
1. Motion pass: consistent page and drawer transitions, list reorder animations, number tickers on KPIs, subtle graph/map entry animations; everything respects prefers-reduced-motion; no animation over 250 ms except the graph replay.
2. Designed 401/403/404/500 and offline pages with clear next steps and request-id display; session-timeout dialog with countdown and safe re-auth; MFA-required interstitial.
3. Onboarding: a short first-run tour per role (skippable, resettable), contextual empty states, a help drawer with the keyboard shortcuts and the need-to-know/disclosure-ladder explainer (X1).
4. Performance budgets in CI: route-level JS budgets, code-splitting of graph/map/PDF viewers, image optimisation, virtualisation everywhere lists can exceed 200 rows, web-vitals reporting to /api/telemetry (no PII), a bundle-analysis report.
5. Accessibility: axe checks in Playwright on every main route, focus management in drawers/dialogs, high-contrast theme option, Hindi UI review pass (P24 strings), screen-reader labels for graph/map alternatives (table views).
6. Visual regression: Playwright screenshot baselines for the shell, dashboards, graph, map, vault, security center, in light and dark, at desktop and tablet widths, run in CI with a documented update procedure.
7. Print and export styles: court-ready print CSS for reports and case briefs (paper theme, page headers with case number and hash).
8. Sandbox demo path (for hackathon judges): docs/demo-script.md rewritten around the new flows; a documented, flagged way to load the synthetic dataset through scripts/dev (never in production images) that shows a visible SANDBOX ribbon; a 3-minute walkthrough (upload FIR + CDR -> ask a cited question -> graph -> timeline -> map -> request access -> approve -> audit verify).
Acceptance: Lighthouse performance >= 85 and accessibility >= 95 on the main routes (record numbers in docs); visual and axe suites green; the demo path works from a clean sandbox.

FINISH: 1) cd server && bun run typecheck && bun test (if you touched /client also: cd client && bun run lint && bun run build; if you touched a Python service, run its pytest). 2) Fix every failure you caused; never weaken or delete a test to pass. 3) Update docs/ so they describe what the code really does. 4) Commit exactly once: git add -A && git commit -m "feat(ui): motion polish, designed error pages, a11y and performance budgets, visual regression suite, sandbox demo path". Do not push. Do not start the next prompt.
~~~

---

## Appendix A — Feature backlog after P26 (ideas, not yet prompts)

- Modus-operandi similarity and series detection: link cases by MO features, entities and geography, with explanations.
- Duplicate/related FIR detection and "this number appears in N other cases" alerts, respecting case-access boundaries.
- Watchlists with alerting on new uploads, warrant-aware.
- Voice-to-FIR draft for field officers using an on-prem multilingual ASR, with an offline-capable PWA.
- Connectors to CCTNS, ICJS, NAFIS and CFCFRMS exports where the buyer supplies access [?: confirm current APIs and permissions with the buyer].
- Parsers for WhatsApp/Telegram/Meta/Google account-data exports, each with its own Section 63 hash certificate.
- Crypto-wallet tracing from imported vendor CSVs (no external calls in airgapped mode).
- Case briefing generator for supervisors (cited, with gaps) and a configurable statutory-timeline tracker (rules supplied by counsel).
- Red-team harness: canary documents and injection corpora run in CI against the agent.
- Face-recognition accuracy dashboard (FMR/FNMR by group on the calibration set) for procurement reviews.
- Single-node appliance image for stations without a data centre.

## Appendix B — What was verified, what was not

Executed in a sandbox (evidence tag [E]): `tsc --noEmit` = 148 errors; `bun test` = 75 pass / 4 fail (two of the failures were my sandbox blocking mem0/OpenAI, so treat that count as weak signal); Zod 4 `z.coerce.boolean()` turns "false" into true and `.partial()` re-applies defaults; Pinecone SDK 9.0.0 rejects array `upsert`/`fetch` and `@langchain/pinecone` 1.0.3 fails the same way; LangChain `PromptTemplate` throws on `{urgent}`; the Cypher validator's label regex flags time literals; the NER service's regexes extract dates as vehicles and Aadhaar/UTR numbers as phones and miss "98765 43210"; Better Auth's Google provider enforces the `hd` claim (this one is fine). Package versions and licences were read from the npm registry.

Read in code (evidence tag [R]): all of server/src, the Prisma schema, the Python services, ledger-service, docker-compose, CI, and the client's pages, API layer, proxy and hooks.

Not read or only skimmed: the shadcn UI components under client/components/ui, several dev scripts (seed-graph, generate-synthetic-data, most of import-folder-dataset), the explainability service internals, most test files, server/data/synthetic-generators. Nothing was run against real Pinecone, Neo4j, R2, OpenAI or Google keys, as you asked.

Web research: my first round of searches in this session returned no readable content, so I re-ran the ones that mattered and only tagged [V] what came back readable (sources below). Everything tagged [?] is prior knowledge or inference and must be verified by the agent before it acts on it. In particular unverified: Docling/PaddleOCR accuracy on Indic scripts, GLiNER model licences, YuNet's licence file, Aadhaar storage rules, mule-account typologies, the CDR technique list, the CRAG paper's details, HyDE guidance, and how the compose Inngest container behaves.

Legal notes (BSA s.63, BNS s.72, JJ Act s.74, CERT-In, DPDP) come from the search results below and from secondary sources; have counsel confirm scope and current text before relying on them.

Insider-threat and UI research (added in the last round): [V] SEI/CERT and CISA insider-threat guides, ORCON (US ICPG 710.1, Europol third-party rule and its critique), NCIC hit confirmation timings, five real incident reports (NZ, NL, UK, US), JIT/approval-fatigue/break-glass guidance, forensic and dynamic watermarking and its removability, reagraph/Sigma/Cytoscape/G6 capabilities, Protomaps/PMTiles/MapLibre/deck.gl. Checked on npm only: Cedar WASM, OpenFGA and Casbin as optional policy engines. Unverified [?]: how well open-source invisible-watermark libraries survive screenshots; the HMAC conflict-of-interest matching (my design); whether seeding synthetic tripwire records is permitted in a live police system; law-enforcement 'deconfliction' practice; rules on depicting India's boundaries and on using government emblems; GIGW requirements. I did not run the app or take screenshots (no browsers or backend in the sandbox), so UI findings come from reading the code.

## Appendix C — Sources consulted

- InsightFace licence: https://github.com/deepinsight/insightface and https://www.insightface.ai/
- OpenCV Zoo SFace (Apache-2.0, 128-d): https://github.com/opencv/opencv_zoo/blob/main/models/face_recognition_sface/README.md
- Pinecone regions: https://docs.pinecone.io/troubleshooting/available-cloud-regions
- GDS legacy Cypher projection deprecated: https://neo4j.com/docs/graph-data-science/current/management-ops/graph-creation/graph-project-cypher-legacy/ ; alpha link-prediction functions: https://neo4j.com/docs/graph-data-science/current/installation/gds-sessions
- Antigravity rules (third-party): https://agentpedia.codes/blog/antigravity-agents-md-not-working-fix and https://agentpedia.codes/ja/blog/antigravity-rules-examples
- BSA s.63(4) and the May 2026 Supreme Court ruling: https://www.scconline.com/blog/post/2026/07/08/sc-upholds-admissibility-of-electronic-evidence-under-section-63-4-bsa/ and https://www.jsalaw.com/?p=58355
- BNS s.72: https://www.advocatekhoj.com/library/bareacts/bharatiyanyayasanhita/72.php
- JJ Act s.74: https://lawx.in/acts/section/114/1026/8854 ; Supreme Court, 7 May 2024: https://api.sci.gov.in/supremecourt/2023/16069/16069_2023_4_1501_52915_Judgement_07-May-2024.pdf
- CERT-In directions 2022: https://www.internetsociety.org/wp-content/uploads/2022/06/IIB-India-CERT-In-Directions-2022.pdf and https://khaitanco.com/sites/default/files/2022-04/Ergo_30042022.pdf
- DPDP Rules 2025: https://www.scconline.com/blog/post/2025/11/14/meity-notified-digital-personal-data-protection-rules-2025/ and https://amlegals.com/dpdp-rules-notified-immediate-actions/
- National Blockchain Framework / Vishvasya: https://www.maritimegateway.com/government-launches-vishvasya-blockchain-technology-stack/ and https://tele.net.in/meity-launches-vishvasya-to-offer-baas-with-geographically-distributed-infrastructure/
- immudb release notes (licence change to BSL): https://github.com/codenotary/immudb/releases/latest
- Contextual retrieval: https://anthropic.com/news/contextual-retrieval
- OWASP agentic ASI06 (secondary write-ups): https://goteleport.com/blog/owasp-top-10-agentic-applications and https://github.com/OWASP/www-project-agent-memory-guard
- SEI/CERT Common Sense Guide to Mitigating Insider Threats: https://www.sei.cmu.edu/documents/619/2022_019_001_886876.pdf ; CISA Insider Threat Mitigation Guide: https://www.cisa.gov/resources-tools/resources/insider-threat-mitigation-guide
- ORCON: https://archive.dni.gov/files/documents/ICPG/ICPG-710-1.pdf ; critique: https://www.sciencedirect.com/science/article/pii/S0740624X04000267
- NCIC hit confirmation: https://ucjis-tac.utah.gov/wp-content/uploads/sites/38/2020/10/A-LOOK-INTO-NCIC-VALIDATIONS-AGENCY-RESPONSABILITES.pdf and https://ucjis-tac.utah.gov/wp-content/uploads/sites/38/2022/09/NCIC_YQYRLOCATE-MORE.pdf
- Insider incidents: https://nltimes.nl/node/37750 ; https://kanivatonga.co.nz/?p=43687 ; https://malaysia.news.yahoo.com/met-officer-abused-role-look-170317202.html ; https://jaxtoday.org/2024/02/07/sheriffs-officer-accused-of-giving-information-to-criminals/
- JIT, approval fatigue, break-glass, segregation of duties: https://www.ibm.com/think/topics/just-in-time-access ; https://appliediam.com/blog/just-in-time-access-zero-standing-privileges/ ; https://anchor-defense.com/articles/just-in-time-access-approval-workflows-federal-iam/
- Forensic and dynamic watermarking: https://www.echomark.com/forensic-watermarking ; https://www.sealpath.com/blog/digital-watermarking-protect-business-sensitive-data/ ; removability: https://wp.nyu.edu/leonardnsternschoolofbusiness-forensicwatermarking/2026/03/05/watermarks-protecting-digital-content-with-visible-invisible-and-forensic-watermarking/
- Graph UI libraries: https://github.com/reaviz/reagraph ; https://linkurious.com/blog/top-javascript-graph-libraries/ ; Protomaps basemaps and PMTiles: https://github.com/protomaps/basemaps
