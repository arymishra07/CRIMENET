-- Ledger Service v2 Schema
-- Run once against the DEDICATED ledger-service database (NOT the app db).

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ledger_entry: the hash chain. ONE writer at a time via pg_advisory_xact_lock.
-- entryHash = sha256(canonicalJson(all non-entryHash fields) || prevHash).
-- signature = ed25519(entryHash, signingKey), base64.
CREATE TABLE IF NOT EXISTS ledger_entry (
  seq           BIGSERIAL    PRIMARY KEY,
  id            UUID         NOT NULL DEFAULT gen_random_uuid(),
  type          TEXT         NOT NULL,
  resource_type TEXT         NOT NULL,
  resource_id   TEXT,
  version       INT          NOT NULL DEFAULT 1,
  payload_hash  TEXT         NOT NULL,
  prev_hash     TEXT         NOT NULL,
  entry_hash    TEXT         NOT NULL,
  signature     TEXT         NOT NULL,
  signer_key_id TEXT         NOT NULL,
  created_at    TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ledger_entry_id_idx ON ledger_entry(id);
CREATE INDEX IF NOT EXISTS ledger_entry_resource_idx ON ledger_entry(resource_type, resource_id);
CREATE UNIQUE INDEX IF NOT EXISTS ledger_entry_resource_version_idx ON ledger_entry(resource_type, resource_id, version)
  WHERE resource_id IS NOT NULL;

-- ledger_checkpoint: Merkle root of a range of entries.
CREATE TABLE IF NOT EXISTS ledger_checkpoint (
  id              UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  from_seq        BIGINT      NOT NULL,
  to_seq          BIGINT      NOT NULL,
  root            TEXT        NOT NULL,
  signature       TEXT        NOT NULL,
  signer_key_id   TEXT        NOT NULL,
  external_anchor JSONB,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS ledger_checkpoint_range_idx ON ledger_checkpoint(from_seq, to_seq);

-- warrant_access: active grants anchored to ledger_entry.
CREATE TABLE IF NOT EXISTS warrant_access (
  id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
  case_id          TEXT         NOT NULL,
  resource         TEXT         NOT NULL,
  granted_to_id    TEXT         NOT NULL,
  granted_by_id    TEXT         NOT NULL,
  ledger_entry_seq BIGINT       REFERENCES ledger_entry(seq),
  status           TEXT         NOT NULL DEFAULT 'ACTIVE',
  legal_basis      TEXT,
  order_reference  TEXT,
  expires_at       TIMESTAMPTZ,
  revoked_at       TIMESTAMPTZ,
  granted_at       TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS warrant_access_case_resource_idx ON warrant_access(case_id, resource);
CREATE INDEX IF NOT EXISTS warrant_access_user_idx ON warrant_access(granted_to_id);
