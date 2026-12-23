import { describe, it, expect } from 'bun:test';
import fs from 'fs';
import path from 'path';
import { getSchema } from 'better-auth/db';

// Every table/column Better Auth (core + all configured plugins: admin, twoFactor, passkey, ...)
// reads or writes must exist in the Prisma schema, otherwise the Prisma adapter throws at runtime
// ("Unknown argument") on sign-in, 2FA enrolment or passkey registration.

function readPrismaModels(): Map<string, Set<string>> {
  const dir = path.join(import.meta.dir, '..', 'prisma', 'schema');
  const models = new Map<string, Set<string>>();
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.prisma'))) {
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    const re = /^model\s+(\w+)\s*\{([\s\S]*?)^\}/gm;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const fields = new Set<string>();
      for (const line of m[2]!.split(/\r?\n/)) {
        const fm = /^\s*(\w+)\s+\S/.exec(line);
        if (fm && !line.trim().startsWith('//') && !line.trim().startsWith('@@')) fields.add(fm[1]!);
      }
      models.set(m[1]!.toLowerCase(), fields);
    }
  }
  return models;
}

describe('Better Auth schema vs Prisma schema', () => {
  it('every Better Auth model and field exists in prisma/schema', async () => {
    const { auth } = await import('../src/lib/auth.js');
    const tables = getSchema(auth.options as Parameters<typeof getSchema>[0]);
    const models = readPrismaModels();
    const missing: string[] = [];
    for (const [modelName, table] of Object.entries(tables)) {
      const prismaFields = models.get(modelName.toLowerCase());
      if (!prismaFields) {
        missing.push(`model ${modelName}`);
        continue;
      }
      for (const field of Object.keys(table.fields)) {
        if (!prismaFields.has(field)) missing.push(`${modelName}.${field}`);
      }
    }
    expect(missing).toEqual([]);
  });
});
