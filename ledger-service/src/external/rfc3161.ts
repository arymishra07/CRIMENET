// RFC 3161 Timestamp Authority adapter.
// The TSA URL comes from the validated settings (TSA_URL, see ../config.ts).
import type { ExternalAnchorResult } from './adapter.js';
import crypto from 'node:crypto';

export class Rfc3161Adapter {
  private readonly tsaUrl: string;

  constructor(url: string | undefined) {
    if (!url) throw new Error('TSA_URL is required for rfc3161 external anchoring');
    this.tsaUrl = url;
  }

  async anchor(root: string): Promise<ExternalAnchorResult> {
    const digest = crypto.createHash('sha256').update(root, 'hex').digest();
    // sha256 OID DER prefix for TimeStampReq
    const sha256OidDer = Buffer.from('3031300d060960864801650304020105000420', 'hex');
    const requestDer = Buffer.concat([sha256OidDer, digest]);

    const response = await fetch(this.tsaUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/timestamp-query' },
      body: requestDer,
      signal: AbortSignal.timeout(10000),
    });

    if (!response.ok) {
      throw new Error('TSA responded with ' + response.status);
    }

    const token = Buffer.from(await response.arrayBuffer()).toString('base64');
    return { type: 'rfc3161', token, tsa: this.tsaUrl, timestampedAt: new Date().toISOString() };
  }
}
