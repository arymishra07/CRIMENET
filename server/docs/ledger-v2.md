# Ledger Service v2 -- Architecture and Security

## Overview

The CrimeNet ledger service is a standalone Express/Bun microservice with its own dedicated Postgres database and OS user (ledger_svc). It implements a signed, sequenced hash chain with Merkle checkpoints and optional external anchoring. The app server communicates with it via X-Internal-Service-Key.

## Trust Model

- Postgres-only mode (LEDGER_EXTERNAL=none, default): tamper-EVIDENT inside DB trust boundary only. A DBA can still alter rows and recompute hashes without external proof.
- RFC 3161 mode (LEDGER_EXTERNAL=rfc3161): each Merkle checkpoint is timestamped by an external TSA. Altering any entry invalidates the root, which no longer matches the TSA token -- tamper-PROOF.
- immudb adapter: BSL-1.1 licence -- requires legal review before production use.
- NBF/Vishvasya: MeitY National Blockchain Framework. Interface only, pending NIC API access.

## Chain Mechanics

Every ledger_entry row contains:
- seq: BIGSERIAL monotonically increasing under pg_advisory_xact_lock
- entry_hash = sha256(canonical_json(fields) ++ prevHash)
- signature: Ed25519 signature of entry_hash
- First-anchor-wins: a conflicting re-anchor raises TAMPER status (status 409)

## Warrant Workflow

POST /api/warrants -> PENDING
POST /api/warrants/:id/approve -> APPROVED (anchored on ledger)
POST /api/warrants/:id/reject -> REJECTED
POST /api/warrants/:id/revoke -> REVOKED (anchored on ledger)

- approver != requester enforced by both server and ledger-service
- RESTRICTED cases (TOWER_DUMP, SENSITIVE_PERSON_PROFILE) require two supervisor approvals
- requireWarrant() checks app DB cache then ledger-service verify (60s cache)

## Anchor Failure Policy

Failures never block intake. Instead:
1. SecurityAlert raised in app DB
2. OutboxEvent queued for Inngest retry
3. Caller proceeds normally

## What Is Anchored

Only hashes and IDs. No personal data in the ledger.
- EVIDENCE_HASH: SHA-256 of raw evidence file bytes
- ARTIFACT_HASH: SHA-256 of derived artifact (OCR text, enhanced image)
- AUDIT_BATCH: Merkle root of audit log rows
- GRAPH_SNAPSHOT: Neo4j graph export hash
- WARRANT_GRANT: after dual approval
- WARRANT_REVOKE: after revocation
- ER_DECISION: entity resolution merge/unmerge
- EXPORT_MANIFEST: case export (P22)

## Environment Variables

See ledger-service/.env.example. Key vars:
- LEDGER_KEY_FILE: path to 32-byte hex Ed25519 seed (never in env)
- LEDGER_EXTERNAL: none|rfc3161|immudb|nbf
- TSA_URL: RFC 3161 TSA endpoint (for rfc3161 mode)
- DATABASE_URL: dedicated ledger Postgres DB (not the app DB)
