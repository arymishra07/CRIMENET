import { describe, it, expect } from 'bun:test';
import { verifyExportSignature } from './export-verify.service.js';
import * as crypto from 'crypto';

describe('Case Export', () => {
  it('verification fails on byte flip (invalid signature)', async () => {
    // Generate an ephemeral keypair
    const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
    const privateDer = privateKey.export({ type: 'pkcs8', format: 'der' });
    const publicDer = publicKey.export({ type: 'spki', format: 'der' });
    
    const pubKeyB64 = Buffer.from(publicDer).toString('base64');

    const manifestJson = JSON.stringify({ version: '1.0', caseId: 'case-1' });
    const sig = crypto.sign(undefined, Buffer.from(manifestJson, 'utf-8'), privateKey).toString('base64');
    
    // Valid verify
    const isValid = await verifyExportSignature(manifestJson, sig, pubKeyB64);
    expect(isValid).toBeTrue();

    // Flip byte in manifest
    const flippedManifest = JSON.stringify({ version: '1.1', caseId: 'case-1' });
    const isValidFlipped = await verifyExportSignature(flippedManifest, sig, pubKeyB64);
    expect(isValidFlipped).toBeFalse();
  });
});
