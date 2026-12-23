# Evidence Vault & Secure Viewer

The Evidence Vault is the primary interface for managing, viewing, and exchanging evidentiary files within CrimeNet. It ensures strict adherence to Need-To-Know principles, chain of custody, and verifiable integrity.

## Architecture & Components

The client UI is split into several discrete modules under `client/features/evidence/components/`:

### 1. Vault Orchestrator
- **Grid, List, and Timeline views**: Toggles seamlessly between thumbnail-based visual grid, a high-density virtualized data table, and a sequential custody timeline.
- **Empty States**: Explicit designs for empty data, quarantine states, and denied access.

### 2. Upload & Ingestion
- **Upload Wizard**: A drag-and-drop queue for initial ingest, polling `GET /api/evidence/:id/timeline` for server-side processing stages (hashing, anchoring, analysis).
- **Import**: Statements and call lists as Excel, OpenDocument, CSV or text file, or as a PDF with text. It says which row holds the headings, what was left out above it and why a row cannot be taken, before anything is stored (`implementation/M40.md`).
- **Processing Ring**: Real-time visual cue for ingestion progress.

### How a file is kept
One file is kept in up to three places of the same bucket. The block "How this file is kept" on the file sheet shows them.

| Place | What lies there | Who opens it |
|---|---|---|
| `quarantine/` | What was received, until it was scanned and the original was compared. An infected file, and a file the scanner could not check, stay here | The scanner; the closed media reader for files that are too large for the scanner |
| `cases/`, `intake/` | The original. Written once, never written over, never removed by the application (except an unused FIR) | Making a working copy, "Compare now", the regular check, download of the original, exports |
| `working/` | A copy made from the original. Compared with the recorded SHA-256 before each use | Everything that reads a file: text, pictures, signatures, tables, importers, media |

A working copy is removed when nobody has used it for `WORKING_COPY_DAYS` (30) and made again when it is needed. A file larger than
the normal limit has none: the media reader makes a checked temporary copy instead. Files stored before this existed stay where they
are; nothing is moved.

### 3. Secure Viewer
- **No Raw Object URLs**: Thumbnails and full-resolution viewer instances proxy through `/api/evidence/:id/tile/:page` for dynamic watermarking and access control.
- **DLP Protections**: Viewer chrome restricts the "Download" button strictly by the user's `hasDownloadGrant` permission. Contains an explicit "Enhanced Copy" toggle.
- **Side Panels**: Correlated OCR extraction and EXIF data rendering alongside the content. Renders derived face boxes natively over the canvas.

### 4. Integrity & Custody
- **Custody Panel**: A ledger-backed immutable timeline of the artifact's lifecycle.
- **Integrity Verifier**: Hits `/api/evidence/:id/verify` to execute a cryptographic check against the global HashBadge ledger and displays an animated result.

### 5. Access Request Cart
- Facilitates the "Blind Hit" process. Users can add un-authorized Level-0 hints to a shopping cart, and submit a batch access request (`POST /api/access/requests`) with specific purpose codes, urgency, and justifications.

## Security Invariants
- All tile and detail fetch requests are case-scoped via `/api/evidence/...`.
- All requests perform `resolveEvidenceAccess` on the backend.
- The UI strictly enforces Next.js `useCan` hooks for feature-gating download controls and workspace tabs.
