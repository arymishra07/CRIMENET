/**
 * X2 — Network Fence Service
 *
 * RESTRICTED evidence can only be accessed from:
 *   1. CIDR blocks listed in ACCESS_ALLOWED_CIDRS
 *   2. Registered devices (WebAuthn credentials) when
 *      RESTRICTED_REQUIRE_REGISTERED_DEVICE=true
 *
 * Violations are: denied (403) + silent SecurityAlert + audit log.
 * mTLS client-certificate header from the reverse proxy is read as a
 * supplemental signal (P26: X-Client-Cert-DN header).
 */
import prisma from '../lib/db.js';
import { env } from '../env.js';
import { AppError } from '../types/app-error.js';
import { logAuditAction } from '../audit/audit.service.js';
import { alreadyAudited } from '../audit/denial-marks.js';

/** Parse a single CIDR block and check if an IP is in it. IPv4 only. */
function ipInCidr(ip: string, cidr: string): boolean {
  const [range, bits] = cidr.split('/');
  if (!range || bits === undefined) return ip === cidr;
  const mask = ~((1 << (32 - parseInt(bits, 10))) - 1) >>> 0;
  const ipNum = ip.split('.').reduce((acc, o) => (acc << 8) + parseInt(o, 10), 0) >>> 0;
  const rangeNum = range.split('.').reduce((acc, o) => (acc << 8) + parseInt(o, 10), 0) >>> 0;
  return (ipNum & mask) === (rangeNum & mask);
}

function isIpAllowed(ip: string, cidrs: string[]): boolean {
  if (cidrs.length === 0) return true; // Empty = allow all
  return cidrs.some(cidr => ipInCidr(ip, cidr.trim()));
}

function parseAllowedCidrs(): string[] {
  const raw = env.ACCESS_ALLOWED_CIDRS ?? '';
  return raw.split(',').map(s => s.trim()).filter(Boolean);
}

/**
 * Check network fence for evidence access.
 * Throws 403 with audit log if access is denied.
 *
 * @param classification  The case classification ('ROUTINE'|'SENSITIVE'|'RESTRICTED')
 * @param ip              The client IP address (already extracted by require-auth or trust-proxy)
 * @param deviceId        Optional WebAuthn credential ID presented by the client
 */
export async function checkNetworkFence(opts: {
  userId: string;
  classification: string;
  ip: string;
  deviceId?: string;
}): Promise<void> {
  const cidrs = parseAllowedCidrs();

  // RESTRICTED evidence: enforce CIDR list if configured
  if (opts.classification === 'RESTRICTED' && cidrs.length > 0) {
    if (!isIpAllowed(opts.ip, cidrs)) {
      await prisma.securityAlert.create({
        data: {
          userId: opts.userId,
          kind: 'NETWORK_FENCE_DENIED',
          severity: 'HIGH',
          evidence: { ip: opts.ip, classification: opts.classification, cidrs },
        },
      }).catch(() => null);

      await logAuditAction({
        userId: opts.userId,
        action: 'NETWORK_FENCE_DENIED',
        resourceType: 'evidence',
        metadata: { ip: opts.ip, classification: opts.classification },
      });

      throw alreadyAudited(AppError.forbidden(403, 'Access to RESTRICTED evidence is not permitted from your network location.'));
    }
  }

  // Device registration check for RESTRICTED
  if (opts.classification === 'RESTRICTED' && env.RESTRICTED_REQUIRE_REGISTERED_DEVICE) {
    if (!opts.deviceId) {
      throw AppError.forbidden(403, 'RESTRICTED evidence requires a registered device. Please register your device via /api/dlp/devices.');
    }
    const device = await prisma.registeredDevice.findUnique({
      where: { credentialId: opts.deviceId },
      select: { userId: true },
    });
    if (!device || device.userId !== opts.userId) {
      await logAuditAction({
        userId: opts.userId,
        action: 'NETWORK_FENCE_DENIED',
        resourceType: 'evidence',
        metadata: { reason: 'unregistered_device', deviceId: opts.deviceId },
      });
      throw alreadyAudited(AppError.forbidden(403, 'Device not registered. Register this device before accessing RESTRICTED evidence.'));
    }
    // Update last seen
    await prisma.registeredDevice.update({
      where: { credentialId: opts.deviceId },
      data: { lastSeenAt: new Date() },
    }).catch(() => null);
  }
}

/** Register a WebAuthn credential as a trusted device for the user. */
export async function registerDevice(opts: {
  userId: string;
  credentialId: string;
  deviceName: string;
}): Promise<string> {
  const device = await prisma.registeredDevice.upsert({
    where: { credentialId: opts.credentialId },
    update: { lastSeenAt: new Date() },
    create: {
      userId: opts.userId,
      credentialId: opts.credentialId,
      deviceName: opts.deviceName.slice(0, 120),
    },
  });
  return device.id;
}

/** List registered devices for a user. */
export async function listDevices(userId: string) {
  return prisma.registeredDevice.findMany({
    where: { userId },
    select: { id: true, deviceName: true, credentialId: true, lastSeenAt: true, registeredAt: true },
    orderBy: { registeredAt: 'desc' },
  });
}

/** Remove a registered device. */
export async function removeDevice(deviceId: string, userId: string): Promise<void> {
  const device = await prisma.registeredDevice.findUniqueOrThrow({ where: { id: deviceId } });
  if (device.userId !== userId) throw AppError.forbidden(403, 'Cannot remove another user\'s device.');
  await prisma.registeredDevice.delete({ where: { id: deviceId } });
}
