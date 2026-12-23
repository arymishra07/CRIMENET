/** The task itself: what counts as solved, for how long, and with which key. */
import { describe, expect, it } from 'bun:test';
import { BASE_BITS, newTask, PARTS, readSolved } from '../src/auth/browser-task.js';
import { solve } from '../scripts/browser-check.js';

const SECRET = 'invented-sign-in-secret-0123456789abcdef';
const MINUTE = 60_000;
const DAY = 86_400_000;
const NOON = Date.UTC(2026, 11, 23, 12);
const solved = (task: string, bits = BASE_BITS) => solve({ task, bits, parts: PARTS });

describe('a solved task', () => {
  it('is accepted for what it was made for, within five minutes', () => {
    const sent = solved(newTask(SECRET, 'sign-in', BASE_BITS, NOON));
    expect(readSolved(SECRET, 'sign-in', sent, NOON + 4 * MINUTE)).toMatchObject({ bits: BASE_BITS });
    expect(readSolved(SECRET, 'sign-in', sent, NOON + 5 * MINUTE)).toBeNull();
  });

  it('is not accepted for anything else', () => {
    const sent = solved(newTask(SECRET, 'sign-in', BASE_BITS, NOON));
    for (const purpose of ['sample-sign-in', 'code', 'backup-code'] as const) expect(readSolved(SECRET, purpose, sent, NOON)).toBeNull();
  });

  it('is new every time', () => {
    const made = Array.from({ length: 50 }, () => newTask(SECRET, 'code', BASE_BITS, NOON));
    expect(new Set(made).size).toBe(50);
  });

  it('cannot be changed: not the purpose, the difficulty, the time or the name', () => {
    const task = newTask(SECRET, 'sign-in', BASE_BITS, NOON);
    const [id, purpose, bits, until, day, mark] = task.split('.');
    const changed = [
      [`${id}x`, purpose, bits, until, day, mark], [id, 'code', bits, until, day, mark], [id, purpose, '1', until, day, mark],
      [id, purpose, bits, String(Number(until) + DAY), day, mark], [id, purpose, bits, until, day, `${mark!.startsWith('A') ? 'B' : 'A'}${mark!.slice(1)}`], [id, purpose, bits, until, day, ''],
    ].map((parts) => parts.join('.'));
    for (const other of changed) {
      const found = solve({ task: other, bits: BASE_BITS, parts: PARTS });
      for (const asked of ['sign-in', 'code'] as const) expect(readSolved(SECRET, asked, found, NOON)).toBeNull();
    }
  });

  it('needs every part, and only real answers', () => {
    const task = newTask(SECRET, 'sign-in', BASE_BITS, NOON);
    const [, numbers] = solved(task).split(';') as [string, string];
    const [first, ...others] = numbers.split(',');
    const sent = [
      undefined, null, '', task, `${task};`, `${task};${others.join(',')}`, `${task};${[...others, others[0]].join(',')}`, `${task};${numbers},0`,
      `${task};${[`${first}.0`, ...others].join(',')}`, `${task};${[`-${first}`, ...others].join(',')}`, `${task};${numbers}${' '.repeat(500)}`, ';;;', '.....;1,2,3,4,5,6,7,8',
    ];
    for (const wrong of sent) expect(readSolved(SECRET, 'sign-in', wrong, NOON)).toBeNull();
    expect(readSolved(SECRET, 'sign-in', `${task};${numbers}`, NOON)).not.toBeNull();
  });

  it('is read only with the secret it was made with', () => {
    const sent = solved(newTask(SECRET, 'sign-in', BASE_BITS, NOON));
    expect(readSolved(`${SECRET}-other`, 'sign-in', sent, NOON)).toBeNull();
  });
});

describe('the key of the day', () => {
  const beforeMidnight = Date.UTC(2026, 11, 23, 23, 58);
  it('changes at midnight, and a task made just before still counts', () => {
    const sent = solved(newTask(SECRET, 'sign-in', BASE_BITS, beforeMidnight));
    expect(readSolved(SECRET, 'sign-in', sent, beforeMidnight + 4 * MINUTE)).not.toBeNull();
    const mark = (day: number) => newTask(SECRET, 'sign-in', BASE_BITS, day).split('.')[4];
    expect(mark(NOON)).not.toBe(mark(NOON + DAY));
  });

  it('of two days ago is not accepted, even for a task that would still be in time', () => {
    // Made with the clock of two days ago and then given a time of today: only the key can give it away.
    const { createHmac } = require('node:crypto') as typeof import('node:crypto');
    const today = Math.floor(NOON / DAY);
    const madeOn = (day: number) => {
      const text = ['invented-name', 'sign-in', BASE_BITS, NOON + 4 * MINUTE, day].join('.');
      const key = createHmac('sha256', SECRET).update(`crimenet/browser-check/v1/${day}`).digest();
      return solved(`${text}.${createHmac('sha256', key).update(text).digest('base64url')}`);
    };
    expect(readSolved(SECRET, 'sign-in', madeOn(today), NOON)).not.toBeNull();
    expect(readSolved(SECRET, 'sign-in', madeOn(today - 1), NOON)).not.toBeNull();
    expect(readSolved(SECRET, 'sign-in', madeOn(today - 2), NOON)).toBeNull();
    expect(readSolved(SECRET, 'sign-in', madeOn(today + 1), NOON)).toBeNull();
  });
});
