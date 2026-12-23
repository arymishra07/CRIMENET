#!/usr/bin/env bun
/**
 * watermark:trace — CLI tool to trace forensic invisible watermarks.
 *
 * Usage: bun run watermark:trace <image-file>
 *
 * Sends the image to the document-analysis-service /watermark/trace endpoint
 * and returns the candidate watermark payload + confidence score.
 *
 * The payload is the first 16 hex chars of the HMAC-SHA256 watermarkId.
 * A DLP investigator can look up the DownloadReceipt by watermarkId prefix
 * to identify the user who received the copy.
 *
 * Requires:
 *   - DOCUMENT_ANALYSIS_SERVICE_URL
 *   - INTERNAL_SERVICE_KEY
 *   Both read from .env via the server env module.
 */
import { readFileSync } from 'fs';
import { safeFetch } from '../src/utils/fetch.js';
import { env } from '../src/env.js';
import { serviceHeaders } from '../src/utils/service-headers.js';
import prisma from '../src/lib/db.js';

const filePath = process.argv[2];

if (!filePath) {
  console.error('Usage: bun run watermark:trace <image-file>');
  process.exit(1);
}

let fileBuffer: Buffer;
try {
  fileBuffer = readFileSync(filePath);
} catch (e) {
  console.error(`Cannot read file: ${filePath}`);
  process.exit(1);
}

const ext = filePath.toLowerCase();
const mimeType = ext.endsWith('.png') ? 'image/png' : 'image/jpeg';

console.log(`Tracing watermark in: ${filePath} (${fileBuffer.length} bytes, ${mimeType})`);

const formData = new FormData();
formData.append('file', new Blob([fileBuffer], { type: mimeType }), 'trace-image.png');

const res = await safeFetch(`${env.DOCUMENT_ANALYSIS_SERVICE_URL}/watermark/trace`, {
  method: 'POST',
  headers: serviceHeaders(),
  body: formData,
});

if (!res.ok) {
  console.error(`Trace request failed: ${res.status} ${await res.text()}`);
  process.exit(1);
}

const result = await res.json() as { payload: string | null; confidence: number; error?: string };

if (!result.payload) {
  console.log(`No watermark detected (confidence: ${result.confidence})`);
  if (result.error) console.log(`Error: ${result.error}`);
  process.exit(0);
}

console.log(`\nWatermark payload: ${result.payload}`);
console.log(`Confidence:        ${(result.confidence * 100).toFixed(0)}%`);

// Look up matching DownloadReceipt by watermarkId prefix
const receipts = await prisma.downloadReceipt.findMany({
  where: { watermarkId: { startsWith: result.payload.slice(0, 16) } },
  include: { user: { select: { name: true, email: true } }, evidenceFile: { select: { originalFileName: true, caseId: true } } },
  orderBy: { at: 'desc' },
  take: 10,
});

if (receipts.length === 0) {
  console.log('\nNo matching DownloadReceipt found in database.');
  console.log('The copy may have been made before receipt logging, or the mark was partially damaged.');
} else {
  console.log(`\nMatching DownloadReceipt(s) — ${receipts.length} found:`);
  for (const r of receipts) {
    console.log(`  [${r.at.toISOString()}] ${r.user.name} <${r.user.email}>`);
    console.log(`    File: ${r.evidenceFile.originalFileName} | Case: ${r.evidenceFile.caseId}`);
    console.log(`    watermarkId: ${r.watermarkId}`);
    console.log(`    deliveredSha256: ${r.deliveredSha256.slice(0, 16)}...`);
  }
}

await prisma.$disconnect();
