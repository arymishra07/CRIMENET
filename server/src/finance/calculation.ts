/**
 * Works out a calculation an officer typed: numbers, + - x and brackets, and one result behind "=". Whole numbers in
 * a bigint with their decimal places beside them, so nothing is rounded, and every step is shown.
 */
import { parseMoney } from './money.js';

interface Exact { units: bigint; places: number }
export type Calculated =
  | { ok: false; problem: string }
  | { ok: true; /** Each step on its own, such as "2 + 2 = 4". */ steps: string[]; holds: boolean; /** "2 + 2 = 4, not 5". */ says: string; /** What was typed in, as decimal text. */ numbers: string[] };

export const LONGEST_CALCULATION = 200;
const SIGN = { '+': '+', '-': '-', x: 'x' } as const;
type Operation = keyof typeof SIGN;
type Token = { number: Exact } | Operation | '(' | ')';

function trimmed({ units, places }: Exact): Exact {
  while (places > 0 && units % 10n === 0n) [units, places] = [units / 10n, places - 1];
  return { units, places };
}

/** With Indian grouping, and paise only where there are any. */
function show(value: Exact): string {
  const { units, places } = trimmed(value);
  const digits = String(units < 0n ? -units : units).padStart(places + 1, '0');
  const whole = digits.slice(0, digits.length - places);
  const part = places ? `.${digits.slice(-places).padEnd(2, '0')}` : '';
  const lead = whole.slice(0, -3).replace(/\B(?=(\d{2})+$)/g, ',');
  return `${units < 0n ? '-' : ''}${lead ? `${lead},` : ''}${whole.slice(-3)}${part}`;
}

function calculate(a: Exact, operation: Operation, b: Exact): Exact {
  if (operation === 'x') return trimmed({ units: a.units * b.units, places: a.places + b.places });
  const places = Math.max(a.places, b.places);
  const [left, right] = [a, b].map(({ units, places: own }) => units * 10n ** BigInt(places - own)) as [bigint, bigint];
  return trimmed({ units: operation === '+' ? left + right : left - right, places });
}

function tokensOf(text: string): Token[] | string {
  const tokens: Token[] = [];
  for (const [part] of text.matchAll(/[\d.,]+|\S/g)) {
    if (/\d/.test(part)) {
      const read = parseMoney(part);
      if (!read.ok) return `"${part}" cannot be read as one number for certain.`;
      tokens.push({ number: trimmed({ units: read.minor, places: 2 }) });
    } else if (part === '(' || part === ')') tokens.push(part);
    else if (/^[xX×]$/.test(part)) tokens.push('x');
    else if (part === '+') tokens.push('+');
    else if (/^[-−–]$/.test(part)) tokens.push('-');
    else return `"${part}" is not allowed. Use numbers, + - x and brackets only.`;
  }
  return tokens;
}

/** One side of "=". The text of a problem when it is not a calculation. */
function workOut(tokens: Token[], steps: string[]): { value: Exact; shown: string } | string {
  let at = 0;
  const broken = 'The calculation is not complete. Write it like 1,05,000 + 18,900 = 1,23,900.';
  type Part = { value: Exact; shown: string };
  const join = (left: Part, operation: Operation, right: Part): Part => {
    const value = calculate(left.value, operation, right.value);
    const [a, b] = [left, right].map((side) => show(side.value));
    steps.push(`${a} ${operation} ${b} = ${show(value)}`);
    return { value, shown: `${left.shown} ${operation} ${right.shown}` };
  };
  function single(): Part | null {
    const token = tokens[at++];
    if (token === '-') {
      const part = single();
      return part && { value: { ...part.value, units: -part.value.units }, shown: `-${part.shown}` };
    }
    if (token === '(') {
      const part = sum();
      return part && tokens[at++] === ')' ? { ...part, shown: `(${part.shown})` } : null;
    }
    return token !== undefined && typeof token === 'object' ? { value: token.number, shown: show(token.number) } : null;
  }
  function row(next: () => Part | null, ...operations: Operation[]): Part | null {
    let left = next();
    while (left && operations.includes(tokens[at] as Operation)) {
      const operation = tokens[at++] as Operation;
      const right = next();
      left = right && join(left, operation, right);
    }
    return left;
  }
  const product = () => row(single, 'x');
  function sum(): Part | null {
    return row(product, '+', '-');
  }
  const done = sum();
  return done && at === tokens.length ? done : broken;
}

export function checkCalculation(text: string): Calculated {
  const no = (problem: string): Calculated => ({ ok: false, problem });
  if (text.length > LONGEST_CALCULATION) return no('This calculation is too long. Give it in parts.');
  const sides = text.split('=');
  if (sides.length !== 2) return no('Give the calculation and its result with one "=" between them, for example 1,05,000 + 18,900 = 1,23,900.');
  const read = sides.map(tokensOf);
  const steps: string[] = [];
  const worked: Array<{ value: Exact; shown: string }> = [];
  for (const tokens of read) {
    if (typeof tokens === 'string') return no(tokens);
    const side = workOut(tokens, steps);
    if (typeof side === 'string') return no(side);
    worked.push(side);
  }
  if (steps.length === 0) return no('There is nothing to work out here.');
  const [left, right] = worked as [typeof worked[number], typeof worked[number]];
  const [a, b] = [show(left.value), show(right.value)];
  const holds = a === b;
  return {
    ok: true, steps, holds, says: `${left.shown} = ${a}${holds ? '' : `, not ${b}`}`,
    numbers: (read as Token[][]).flat().flatMap((token) => (typeof token === 'object' ? [show(token.number)] : [])),
  };
}
