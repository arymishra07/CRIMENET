import type { Request, Response, NextFunction } from 'express';

/** Anything that names or locates a protected person. */
const IDENTITY_KEYS = new Set([
  'firstName', 'lastName', 'name', 'fullName', 'nameNormalized', 'aliases', 'fatherName',
  'phone', 'email', 'nationalId', 'address', 'dateOfBirth', 'photoR2Key',
  'label', 'counterpartyRaw', 'accountNumber',
]);

const PROTECTED = new Set(['VICTIM_SEXUAL_OFFENCE', 'CHILD_IN_CONFLICT', 'CHILD_VICTIM_WITNESS']);

/** Keeps the field's kind, so a screen never tries to list a string or format "[REDACTED]" as a date. */
function redacted(key: string, value: unknown): unknown {
  if (Array.isArray(value)) return [];
  return key === 'dateOfBirth' || key === 'photoR2Key' ? null : '[REDACTED]';
}

export function sensitiveMaskMiddleware(req: Request, res: Response, next: NextFunction) {
  const originalJson = res.json;

  res.json = function (body: any) {
    const session = (req as any).session || {};
    const unmaskedPersonIds: string[] = session.unmaskedPersonIds || [];

    const mask = (value: any): any => {
      if (value === null || typeof value !== 'object') return value;
      // Dates and decimals serialise themselves; copying their fields would empty them.
      if (typeof value.toJSON === 'function') return mask(value.toJSON());
      if (Array.isArray(value)) return value.map(mask);

      const isMinor = value.isMinor === true || value.properties?.isMinor === true;
      const sensitivity = value.sensitivity || value.properties?.sensitivity;
      const id = value.id || value.personId;
      const hide = (isMinor || PROTECTED.has(sensitivity)) && (!id || !unmaskedPersonIds.includes(id));

      const out: Record<string, unknown> = {};
      for (const [key, field] of Object.entries(value)) {
        out[key] = hide && IDENTITY_KEYS.has(key) && field !== null ? redacted(key, field) : mask(field);
      }
      return out;
    };

    return originalJson.call(this, mask(body));
  };

  next();
}
