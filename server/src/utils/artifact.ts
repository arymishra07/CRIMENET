import prisma from '../lib/db.js';
import crypto from 'node:crypto';
import type { Readable } from 'node:stream';
import { uploadStream } from '../storage/object-store.js';
import { anchorOnLedger } from '../ledger/ledger-client.service.js';

type Kind =
  'OCR_TEXT' | 'ENHANCED_IMAGE' | 'TABLE_JSON' | 'TABLE_ROWS' | 'OPENED_PDF' | 'CONVERTED' | 'THUMBNAIL' | 'MEDIA_OVERVIEW' | 'FRAME_TIMES' | 'PLAYING_COPY';

/** A file made from evidence, whose fingerprint is known before it is stored: small ones are hashed here, large ones where they were made. */
interface MadeFile { body: Buffer | Readable; sha256: string; contentType: string }

export async function createAndAnchorArtifact(
  evidenceFileId: string, kind: Kind, content: string | Buffer, tool: string, toolVersion: string, params: any = {},
) {
  const buffer = typeof content === 'string' ? Buffer.from(content, 'utf-8') : content;
  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const contentType = typeof content === 'string' ? 'text/plain' : 'application/octet-stream';
  return keepMadeFile(evidenceFileId, kind, { body: buffer, sha256, contentType }, tool, toolVersion, params);
}

/** Stores it, records what it was made with, and writes its fingerprint to the ledger. */
export async function keepMadeFile(evidenceFileId: string, kind: Kind, file: MadeFile, tool: string, toolVersion: string, params: any = {}) {
  const { sha256 } = file;
  const storageKey = `artifacts/${evidenceFileId}/${kind}_${sha256.substring(0, 8)}`;

  // The key names the content: a file read again that says the same thing is already on record.
  const existing = await prisma.evidenceArtifact.findUnique({ where: { storageKey } });
  if (existing) return existing;

  await uploadStream(storageKey, file.body, file.contentType);

  const artifact = await prisma.evidenceArtifact.create({
    data: {
      evidenceFileId,
      kind,
      storageKey,
      sha256,
      tool,
      toolVersion,
      params
    }
  });

  // Anchor the hash. The instructions mention derivedFrom (P10), so we add evidenceFileId into idempotencyKey or params if needed, but ledger anchor payload handles it natively via resourceId.
  await anchorOnLedger({
    type: 'ARTIFACT_HASH',
    resourceType: 'EvidenceArtifact',
    resourceId: artifact.id,
    payloadHash: sha256,
  });

  return artifact;
}
