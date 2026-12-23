import fs from 'fs';
import path from 'path';
import { parse } from 'csv-parse';
import prisma from '../lib/db.js';
import { OffenceAct } from '../generated/prisma/client.js';

export async function loadOffences() {
  const csvPath = path.resolve(process.cwd(), 'data/offences/offences-stub.csv');
  if (!fs.existsSync(csvPath)) {
    console.warn('offences-stub.csv not found');
    return;
  }

  const parser = fs.createReadStream(csvPath).pipe(
    parse({ columns: true, skip_empty_lines: true })
  );

  for await (const record of parser) {
    await prisma.offenceSection.upsert({
      where: { code: record.code },
      update: {
        act: record.act as OffenceAct,
        title: record.title,
        ipcEquivalent: record.ipcEquivalent || null,
        category: record.category || null,
        isSexualOffence: record.isSexualOffence === 'true',
        isHeinous: record.isHeinous === 'true',
        severityWeight: parseInt(record.severityWeight || '0', 10),
      },
      create: {
        code: record.code,
        act: record.act as OffenceAct,
        title: record.title,
        ipcEquivalent: record.ipcEquivalent || null,
        category: record.category || null,
        isSexualOffence: record.isSexualOffence === 'true',
        isHeinous: record.isHeinous === 'true',
        severityWeight: parseInt(record.severityWeight || '0', 10),
      },
    });
  }
}
