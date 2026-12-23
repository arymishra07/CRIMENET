import * as crypto from 'crypto';
import qrcode from 'qrcode';
import { env } from '../env.js';

export async function verifyExportSignature(
  manifestJson: string,
  signatureBase64: string,
  publicKeyBase64: string
): Promise<boolean> {
  try {
    const pubKey = crypto.createPublicKey({
      key: Buffer.from(publicKeyBase64, 'base64'),
      format: 'der',
      type: 'spki'
    });
    return crypto.verify(undefined, Buffer.from(manifestJson, 'utf-8'), pubKey, Buffer.from(signatureBase64, 'base64'));
  } catch (err) {
    return false;
  }
}

export async function generateVerificationQr(exportId: string): Promise<string> {
  const url = `${env.CLIENT_URL}/verify/${exportId}`;
  return await qrcode.toDataURL(url);
}
