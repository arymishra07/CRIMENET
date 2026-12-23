# DLP — Deterrence and Detection Layer (X2)

## Overview

X2 builds a layered deterrence and detection system. An authorized insider can photograph a screen — we cannot prevent that. What we can do:

- **Shrink what leaves**: the viewer streams rasterized tiles and exports hold redacted copies; the original leaves only through its own guarded download
- **Make every copy attributable**: every raster tile and every downloaded working copy carries the recipient's identity
- **Catch snooping early**: tripwires, volume guards, and network fencing detect and alert on anomalous access

---

## 1. Secure Viewer

### How it works

`GET /api/evidence/:id/viewer-session` → issues a **ViewerToken** (60 s TTL, bound to session ID, IP hash, user-agent). The response contains:
- `tokenId` — opaque id for the next tile request
- `totalPages`, `expiresAt`, `classification`, `mimeType`, `fileName`
- No `storageKey`, no presigned S3 URL, no original bytes

`GET /api/evidence/:id/tile/:page?token=<tokenId>` → consumes the token (single-use), calls `document-analysis-service/render` which:
1. Fetches the file from S3/R2 server-side
2. Rasterizes the page to PNG at 150 DPI (120 DPI for RESTRICTED)
3. Overlays the dynamic visible watermark tiled diagonally at low opacity + corner stamp
4. Returns PNG bytes

The response headers include `X-Next-Viewer-Token` for the client to use on the next page. `Cache-Control: no-store` prevents any caching.

### What the browser never receives
- Object-store presigned URLs
- The original file bytes
- The raw storage key

### Visible watermark content
`Full Name | email@police.gov.in | Station Name | 2026-09-24 01:23:45 UTC | SID:abc12345 IP:ff001122`

Tiled diagonally at ~24% opacity in red. A corner stamp identifies the copy as `RESTRICTED COPY | Full Name`.

---

## 2. Forensic (Invisible) Watermark

### Library
`invisible-watermark` (Apache-2.0), DWT-DCT-SVD encoding, embeds 64 bits. Images only: other file types carry no
invisible mark. The mark is read back before the file is handed out.

### Payload
HMAC-SHA256 over `userId:sessionId:evidenceFileId:minuteEpoch`, using `WATERMARK_HMAC_SECRET`. First 64 bits (16 hex chars) embedded per delivery.

**Deterministic**: given the inputs, the same watermark ID is always produced. This enables reverse lookup: find the user by computing HMAC for each candidate.

### Robustness
The mark survives a lossless copy. It does **not** reliably survive re-compression or resizing: in tests JPEG
quality 70 kept it in 0 to 8 cases out of 10 depending on the picture (none for scanned documents), and resizing to
half never did. A missing mark therefore says nothing about where a copy came from.

Treat the invisible mark as **corroborating evidence** in an investigation, not as irrefutable proof. It identifies the likely recipient; court proceedings require additional evidence.

### Tracing a leaked copy
```bash
bun run watermark:trace <image-file>
```

Or: upload to `POST /api/watermark/trace` (AUDIT_LOGGER role only). Returns `{ payload, confidence }`.

### CRITICAL: Original file never altered
- Stored originals in R2 are never touched
- Watermarked copies are labelled working copies
- A case export holds redacted copies, never the original. Its signed list names the SHA-256 of each original
- The untouched file is handed out by `POST /api/evidence/:id/original` only: own permission, fresh code, written reason, audit
- A working copy of anything but a picture is the redacted text. A file that cannot be redacted with certainty gives no working copy

---

## 3. Download Policy

| Case classification | Uploader downloading own file | Other ROUTINE download |
|--------------------|-------------------------------|------------------------|
| ROUTINE | Allowed — watermarked + budgeted + audited | Requires DOWNLOAD grant (X1) |
| SENSITIVE | Requires supervisor-approved DOWNLOAD grant | Requires supervisor-approved DOWNLOAD grant |
| RESTRICTED | Requires supervisor-approved DOWNLOAD grant + registered device + allowed network | Same |

### Per-user daily budgets (role defaults, env-configurable)
| Role | Files/day | MB/day |
|------|-----------|--------|
| INSPECTOR | 10 | 500 MB |
| SUPERVISOR, STATION_HEAD | 20 | 1 GB |
| FORENSIC_EXPERT | 30 | 2 GB |

Classification multipliers:
- SENSITIVE: 50% of normal budget
- RESTRICTED: 25% of normal budget

At 80% usage: `X-Step-Up-Required: 1` header triggers client-side MFA prompt.  
At 100%: 429 Too Many Requests + HIGH SecurityAlert raised.

### DownloadReceipt
Every delivery writes:
```
DownloadReceipt { userId, evidenceFileId, deliveredSha256, watermarkId, sizeBytes, at }
```
The `deliveredSha256` is the SHA-256 of the **watermarked** copy (not the original). Anchored on the ledger (non-blocking).

---

## 4. Tripwires

> ⚠️ **Legal requirement**: `TRIPWIRES_ENABLED=false` by default. Set to `true` only after confirming with counsel that seeding synthetic decoy records in a live police system is permitted under applicable law. [See task X2 legal note]

### What tripwires are
Synthetic decoy records created **only** by the AUDIT_LOGGER role via `POST /api/tripwires`. They:
- Are **never real people, cases, or files**
- Are **never auto-seeded** — always explicit API calls with full audit trail
- Are distributed per station to catch station-level snooping
- Carry a `TripwireRecord` with `resourceType`, `resourceId`, `templateName`, `stationId`

### What happens on access
Any read, search hit, or view by a non-auditor:
1. Fires a **silent** HIGH `SecurityAlert` visible only to AUDIT_LOGGER role
2. Writes a `TripwireHit` record
3. Logs a `TRIPWIRE_HIT` audit entry
4. The accessing user is **never notified** — they see the resource normally
5. The case owner is **never notified**

### Tripwire exclusion
The `tripwireWhere()` helper in `server/src/dlp/tripwire-scope.ts` returns `{ isTripwire: false }` for all non-auditor queries. It must be applied to every Prisma query against:
- `evidenceFile`
- `person` (when `isTripwire` is added to that model)
- CDR phone numbers, vehicles, bank accounts (when flagged)

Health check: the analytics pipeline must prove tripwires are excluded (call `tripwireWhere()` in all analytics queries).

---

## 5. Volume and Pattern Guards

Per-user rolling counters (stored in `ActivityCounter`):
- Searches, views, downloads per HOUR and DAY
- Sequential-enumeration hits (incrementing phone/plate patterns)
- Outside-case access attempts (blocked by X1, counted here)

**Thresholds** (configurable in service code):
| Guard | Threshold | Severity |
|-------|-----------|---------|
| Hourly searches | 50 | MEDIUM |
| Daily searches | 200 | MEDIUM |
| Daily downloads | 30 | MEDIUM |
| Sequential hits/hour | 5 | HIGH |
| Outside-case hits/hour | 3 | HIGH |

Violations fire `SecurityAlert` (kind: `VOLUME_ALERT`) and log `VOLUME_ALERT` audit action. Feeds X3 anomaly detection.

---

## 6. Network and Device Fencing

### CIDR fencing (`ACCESS_ALLOWED_CIDRS`)
If non-empty, RESTRICTED evidence can only be accessed from listed CIDR blocks.  
Violations: 403 + HIGH SecurityAlert + `NETWORK_FENCE_DENIED` audit.

```
ACCESS_ALLOWED_CIDRS=10.0.0.0/8,172.16.0.0/12
```

### Registered devices (`RESTRICTED_REQUIRE_REGISTERED_DEVICE=true`)
RESTRICTED evidence requires a registered device (WebAuthn credential ID). Device is registered via `POST /api/dlp/devices`. Unregistered devices → 403.

### mTLS (P26 reverse-proxy)
The `X-Client-Cert-DN` header from the reverse proxy can supplement device checks. Currently logged but not enforced (planned for P26 completion).

---

## 7. UI Contract (U5)

### Viewer session API
```
GET /api/evidence/:id/viewer-session
→ {
    tokenId: string,        // Use for first tile request
    totalPages: number,
    watermarkProfile: string,  // Visible label (name only)
    expiresAt: string,
    classification: 'ROUTINE'|'SENSITIVE'|'RESTRICTED',
    mimeType: string,
    fileName: string,
    isRestricted: boolean
  }
```

### Tile API
```
GET /api/evidence/:id/tile/:page?token=<tokenId>
→ PNG bytes (image/png)
Headers:
  Cache-Control: no-store
  X-Next-Viewer-Token: <newTokenId>  // Use for next page
  X-Content-Type-Options: nosniff
```

### Download working copy
```
GET /api/evidence/:id/download-working-copy
→ A picture with a watermark, or the redacted text or table of another file; 409 when it cannot be redacted
Headers:
  Content-Disposition: attachment; filename="<original>"
  X-Watermark-Id: <first 8 chars of watermarkId>
  X-Step-Up-Required: 1  (if at 80% budget — client should prompt MFA)
```

### Download the untouched original
```
POST /api/evidence/:id/original   { "reason": "at least 10 letters" }
→ The bytes as they were received, after a check against the recorded SHA-256
Headers:
  X-Original-Sha256: <sha-256>
```

### Export of a case
A ROUTINE case gives its package at once. An export of a SENSITIVE or RESTRICTED case waits until a second officer approves
it, and there is no package before that. See `docs/implementation/M15.md`.

---

## API Reference

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/evidence/:id/viewer-session` | requireAuth | Issue viewer token |
| GET | `/api/evidence/:id/tile/:page?token=` | requireAuth | Get watermarked tile |
| GET | `/api/evidence/:id/download-working-copy` | requireAuth | Download watermarked picture or redacted text |
| POST | `/api/evidence/:id/original` | evidence: downloadOriginal, fresh code | Download the untouched file |
| POST | `/api/tripwires` | AUDIT_LOGGER | Create tripwire |
| GET | `/api/tripwires?stationId=` | AUDIT_LOGGER | Tripwire stats |
| DELETE | `/api/tripwires/:id` | AUDIT_LOGGER | Deactivate tripwire |
| GET | `/api/dlp/budget` | Any | Own download budget |
| GET | `/api/dlp/devices` | Any | Own registered devices |
| POST | `/api/dlp/devices` | Any | Register device |
| DELETE | `/api/dlp/devices/:id` | Any | Remove device |
| POST | `/api/watermark/trace` | AUDIT_LOGGER | Trace watermark from image |
