# CrimeNet

**CrimeNet** is a retrospective criminal-intelligence and case-analysis workspace for investigators. It ingests multi-source case materials—FIRs, Call Detail Records (CDRs), bank statements, surveillance/intelligence reports, and photos—and surfaces them as an interactive **link chart**, **timeline**, **money trail**, **CDR analysis**, and **geospatial map**, with source provenance behind every item.

Every uploaded file is hashed (SHA-256) and recorded on an **Ed25519-signed hash-chain ledger**, and every read or write of case data is written to an **audit log**.

---

## Architecture & Services

CrimeNet runs as a modular multi-service stack via Docker Compose:

| Service | Tech Stack | Role |
|---|---|---|
| `client` | Next.js 16, React 19, Tailwind CSS, `reagraph`, `deck.gl`, `maplibre-gl` | Investigator web app (`http://localhost:3000`) |
| `server` | Bun 1.3.14, Express 5, Prisma 7, Zod 4, LangGraph/OpenAI | REST API (`http://localhost:4000`), RBAC, Inngest worker host |
| `postgres` | PostgreSQL 17 + `pgvector` | Primary relational database & default vector store |
| `neo4j` | Neo4j 5 Community + GDS + APOC | Knowledge graph & graph analytics |
| `objectstore` | VersityGW (S3-compatible) | Raw evidence file storage |
| `ledger-service` | Express 5, `@noble/ed25519`, PostgreSQL 17 (`ledger-db`) | Tamper-evident signed hash-chain ledger |
| `inngest` | Inngest v1.56.0 | Asynchronous background job runner |
| `ner-service` | FastAPI, GLiNER, Transformers, `indic-transliteration` | Multilingual NER, rule extraction, Devanagari transliteration |
| `face-recognition-service` | FastAPI, OpenCV (YuNet/SFace), optional InsightFace/GFPGAN | Face detection & embedding |
| `document-analysis-service` | FastAPI, `pytesseract`, `pdfplumber`, OpenCV, `invisible-watermark` | OCR, PDF/office parsing, image enhancement, watermarking |

---

## Core Capabilities

- **Case & Evidence Management:** Multi-format upload (PDF, DOCX, CSV/XLSX, images, audio/video) with S3 storage, SHA-256 hashing, and stage-by-stage processing logs.
- **OCR & Document Intelligence:** Automated text extraction, deskewing/denoising, and table/office-file ingestion.
- **Named Entity Recognition & Entity Resolution:** Extracts people, phone numbers, vehicle plates, locations, and organizations; supports fuzzy/phonetic matching and human-confirmed alias merging.
- **CDR Analysis:** Per-number call/SMS breakdown, common numbers, top contacts, burst detection, conference calls, roaming periods, activity heatmaps, and warrant-gated tower dumps.
- **Money Trail & Timeline:** Bank statement parsing, transaction linking, watch-lists, and chronological case timelines.
- **Knowledge Graph & Geospatial Map:** Neo4j-backed interactive link charts (`reagraph`) and H3 hexagonal geospatial risk/event maps (`maplibre-gl` + `deck.gl`).
- **Security & Governance:** Better Auth, role-based access control (RBAC), protected-person name/number masking, need-to-know access requests, break-glass access, DLP watermarking, and full audit logging.
- **Optional AI/LLM Assistant:** Natural-language querying (LangGraph + OpenAI-compatible endpoint) with `LLM_USE=fallback` so sensitive cases never leave the local stack.

---

## Quick Start

### Prerequisites
- **Docker Desktop** (with Compose v2, 8 GB RAM recommended)
- **Bun** (optional, for seeding sample cases on the host)

### 1. Start the Stack
```bash
bash scripts/dev-up.sh        # or: make up
```
This generates `.env` with fresh local secrets, builds all images, runs database migrations, and waits until every service is healthy.

### 2. Open the App
- **Web App:** `http://localhost:3000` (pick a sample account on the sign-in page)
- **API Server:** `http://localhost:4000`

### 3. Load Fictional Sample Cases (Optional)
```bash
cd server
bun install
bun run dev:seed
```

---

## Useful Commands

| Command | Description |
|---|---|
| `make up` | Generate `.env` (if missing) and start all services |
| `make down` | Stop all containers while keeping data |
| `make reset` | Stop all containers and delete local volumes |
| `make logs` | Follow container logs |
| `docker compose ps` | Check health/status of all services |
| `cd server && bun run check:keys` | Verify configured external API keys |
| `bash scripts/verify.sh` | Run typechecks, lint, tests, and builds |

---

## Optional Environment Settings (`.env`)

All settings are documented in `.env.example`. The core stack runs **100% locally without any third-party API keys**.

- **LLM / Natural-Language Query:** Set `LLM_API_KEY`, `LLM_BASE_URL`, `LLM_MODEL_FAST`, `LLM_MODEL_STRONG`, and `LLM_USE=fallback`.
- **Embeddings / Semantic Search:** Set `EMBEDDING_MODEL` (or `EMBEDDING_MODEL=none` to disable).
- **Google / OIDC Sign-In:** Set `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` or `OIDC_ISSUER` / `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET`.
- **Map Basemap:** Supply `client/public/tiles/india.pmtiles` or set `NEXT_PUBLIC_MAP_TILES_URL`.
