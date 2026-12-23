/** Does the sum that the sign-in page does in the browser. For the local scripts and the tests. */
import { createHash } from 'node:crypto';

export const CHECK_HEADER = 'X-Browser-Check';

export interface Task {
  task: string;
  bits: number;
  parts: number;
}

export function solve({ task, bits, parts }: Task): string {
  const numbers = Array.from({ length: parts }, (_, part) => {
    let n = 0;
    while (createHash('sha256').update(`${task}:${part}:${n}`).digest().readUInt32BE(0) >>> (32 - bits) !== 0) n++;
    return n;
  });
  return `${task};${numbers.join(',')}`;
}

/** The header for one try, with a task from the server at `address`. */
export async function browserCheck(address: string, purpose: string, headers: Record<string, string> = {}, origin = address): Promise<Record<string, string>> {
  const response = await fetch(`${address}/api/auth/browser-check`, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify({ purpose }),
  });
  if (!response.ok) throw new Error(`The browser check was refused with ${response.status}: ${await response.text()}`);
  return { [CHECK_HEADER]: solve((await response.json()) as Task) };
}
