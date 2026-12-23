import { afterAll, describe, expect, it } from 'bun:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Pool } from 'pg';
import { createAnchorRouter } from '../routes/anchor.js';

/** Stands in for the table: answers like Postgres does for this one query. */
const asked: unknown[][] = [];
const pool = {
  query: async (_sql: string, values: [string, number]) => {
    asked.push(values);
    return { rows: [2, 5, 9].filter((seq) => seq > values[1]).map((seq) => ({ seq: String(seq), resource_id: `r${seq}`, payload_hash: 'h' })) };
  },
} as unknown as Pool;
const server = express().use('/anchor', createAnchorRouter(pool)).listen(0);
afterAll(() => void server.close());
const get = async (query: string) => { const answer = await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/anchor/batches?${query}`); return { status: answer.status, body: (await answer.json()) as { entries?: Array<{ seq: number }> } }; };

describe('batches of one type', () => {
  it('takes the records of direct access, all of them or those after a number', async () => {
    expect((await get('type=DIRECT_ACCESS_BATCH')).body.entries?.map((entry) => entry.seq)).toEqual([2, 5, 9]);
    expect((await get('type=DIRECT_ACCESS_BATCH&after=5')).body.entries?.map((entry) => entry.seq)).toEqual([9]);
    expect(asked).toEqual([['DIRECT_ACCESS_BATCH', 0], ['DIRECT_ACCESS_BATCH', 5]]);
  });

  it('refuses what is no number and no known type', async () => {
    expect((await get('type=DIRECT_ACCESS_BATCH&after=x')).status).toBe(400);
    expect((await get('type=DIRECT_ACCESS_BATCH&after=-1')).status).toBe(400);
    expect((await get('type=ANYTHING')).status).toBe(400);
  });
});
