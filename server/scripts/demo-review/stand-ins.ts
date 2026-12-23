/**
 * The two things the demo cannot run for real. Both say so in what they are called, and neither looks at
 * what a document says.
 */
import { join } from 'node:path';

export const SCANNER_NAME = 'STAND-IN, not a real virus scanner';
export const NAME_READER_NAME = 'STAND-IN for the name reader: it finds no names';

export type ScannerMode = 'says-clean' | 'hangs-up' | 'absent';

export async function scannerStandIn(host: string, program = join(import.meta.dir, 'stand-in-scanner.ts')) {
  async function start() {
    const child = Bun.spawn({ cmd: [process.execPath, '--no-env-file', program, host], stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' });
    const said = child.stdout.getReader();
    if ((await said.read()).done) throw new Error(`The stand-in for the virus scanner could not start on ${host}, port 3310.`);
    return { child, said };
  }
  let running: Awaited<ReturnType<typeof start>> | null = await start();
  const stop = async () => {
    running?.child.kill();
    await running?.child.exited;
    running = null;
  };
  return {
    stop,
    async set(next: ScannerMode) {
      if (next === 'absent') return stop();
      running ??= await start();
      running.child.stdin.write(`${next}\n`);
      running.child.stdin.flush();
      await running.said.read();
    },
  };
}

/** The real one loads about 2 GB of language models. Names play no part in comparing amounts. */
export const nameReaderStandIn = () =>
  Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => Response.json({ entities: [], relations: [], note: NAME_READER_NAME }) });
