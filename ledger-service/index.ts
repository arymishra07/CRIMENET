/**
 * Ledger Service v2 -- signed, sequenced hash chain with Merkle checkpoints.
 *
 * TAMPER-EVIDENCE NOTE: Postgres-only mode provides tamper-evidence within
 * the DB trust boundary. A privileged DB admin can still alter ledger_entry
 * rows and recompute hashes, UNLESS an external anchor (rfc3161, nbf) has
 * already been published. Set LEDGER_EXTERNAL=rfc3161 in production with a
 * trusted TSA to achieve tamper-PROOF anchoring outside the DB boundary.
 *
 * Key management: LEDGER_KEY_FILE must point to a 32-byte hex-encoded Ed25519
 * private key seed, readable only by the ledger service process. In production,
 * replace loadSigningKey() in chain.ts with a KMS/HSM call.
 */
import express from 'express';
import cors from 'cors';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { loadLedgerSettings } from './src/config.js';
import { configureSigner } from './src/chain.js';
import { createPool } from './src/db.js';
import { healthCheck } from './src/routes/health.js';
import { requireServiceKey } from './src/service-key.js';

// Fail fast: exits 1 naming every missing/invalid variable (values are never printed).
const settings = loadLedgerSettings();

// Outside production a missing key is created once, at LEDGER_KEY_FILE when set, so that signatures
// still verify after a restart. In production the file must already exist (config.ts).
const keyFile = settings.keyFile ?? path.join(process.cwd(), '.dev-signing.key');
if (settings.nodeEnv !== 'production' && !fs.existsSync(keyFile)) {
  fs.writeFileSync(keyFile, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  console.log(`[ledger] Generated dev signing key at ${keyFile}`);
}
configureSigner({ keyFile, keyId: settings.keyId });

const app = express();
app.use(cors({ origin: settings.allowedOrigin }));
app.use(express.json());

const pool = createPool(settings);
app.get('/health', healthCheck(pool));

app.use(requireServiceKey(settings.internalServiceKey, settings.previousServiceKey));

async function runMigrations() {
  const migrationsDir = path.join(import.meta.dir ?? process.cwd(), 'migrations');
  if (!fs.existsSync(migrationsDir)) throw new Error(`Migrations folder not found: ${migrationsDir}`);
  const files = fs.readdirSync(migrationsDir).filter(f => f.endsWith('.sql')).sort();
  for (const file of files) {
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    try {
      await pool.query(sql);
      console.log(`[ledger] Migration applied: ${file}`);
    } catch (err: any) {
      if (!err.message.includes('already exists')) {
        console.error(`[ledger] Migration error in ${file}:`, err.message);
        throw err;
      }
    }
  }
}

import { createAnchorRouter } from './src/routes/anchor.js';
import { createWarrantRouter } from './src/routes/warrant.js';

app.use('/anchor', createAnchorRouter(pool));
app.use('/warrant', createWarrantRouter(pool));

const PORT = settings.port;
runMigrations()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`[ledger] Service running on port ${PORT} -- mode: ${settings.external}`);
    });
  })
  .catch((err) => {
    console.error('[ledger] Startup failed:', err);
    process.exit(1);
  });
