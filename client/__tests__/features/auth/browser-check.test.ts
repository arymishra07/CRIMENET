import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { withBrowserCheck } from '@/features/auth/lib/browser-check';

const TASK = { task: 'made-up.task', bits: 6, parts: 3 };
const asked: unknown[] = [];
function server(...answers: Response[]) {
  asked.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    asked.push([url, JSON.parse(String(init.body))]);
    return answers.shift() ?? Response.json(TASK);
  }));
}
afterEach(() => vi.unstubAllGlobals());

/** The server's own rule: every number gives a hash that starts with enough zero bits. */
const isSolved = (sent: string) => {
  const [task, numbers] = sent.split(';');
  const found = numbers!.split(',');
  return task === TASK.task && found.length === TASK.parts &&
    found.every((n, part) => createHash('sha256').update(`${task}:${part}:${n}`).digest().readUInt32BE(0) >>> (32 - TASK.bits) === 0);
};

describe('the browser check', () => {
  it('solves the task it was given and sends it with the request', async () => {
    server();
    const steps: boolean[] = [];
    const sent: string[] = [];
    const answer = await withBrowserCheck('code', async (headers) => {
      sent.push(headers['X-Browser-Check']!);
      return { status: 200 };
    }, (checking) => steps.push(checking));
    expect(answer.status).toBe(200);
    expect(asked).toEqual([['/api/auth/browser-check', { purpose: 'code' }]]);
    expect(sent).toHaveLength(1);
    expect(isSolved(sent[0]!)).toBe(true);
    expect(steps).toEqual([true, false]);
  });

  it('takes a new task when the first one was too old or too easy, and does not go on for ever', async () => {
    server();
    const send = vi.fn(async () => ({ status: 428 }));
    send.mockResolvedValueOnce({ status: 428 }).mockResolvedValueOnce({ status: 200 });
    expect(await withBrowserCheck('sign-in', send)).toEqual({ status: 200 });
    expect(asked).toHaveLength(2);
    send.mockClear();
    server();
    expect(await withBrowserCheck('sign-in', send)).toEqual({ status: 428 });
    expect(send).toHaveBeenCalledTimes(3);
  });

  it('tells how long to wait and makes no request', async () => {
    server(Response.json({ code: 'TOO_MANY_TRIES', message: 'Too many tries from this network. Try again in 14 minutes.', retryAfterSeconds: 840 }, { status: 429 }));
    const send = vi.fn();
    const steps: boolean[] = [];
    await expect(withBrowserCheck('sign-in', send, (checking) => steps.push(checking))).rejects.toThrow('Try again in 14 minutes.');
    expect(send).not.toHaveBeenCalled();
    expect(steps.at(-1)).toBe(false);
  });

  it('says what to do in a browser that cannot do it', async () => {
    server();
    vi.stubGlobal('crypto', {});
    await expect(withBrowserCheck('sign-in', vi.fn())).rejects.toThrow(/https/);
  });
});
