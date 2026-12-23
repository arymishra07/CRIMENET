/** Starts the recorder of direct access. A process of its own: it goes on when the application is down. */
import { readRawEnv } from '../../config/raw-env.js';
import { Collector } from './collector.js';
import { recorderSettings } from './settings.js';

const PASS_EVERY_MS = 10_000;
const BEAT_EVERY_MS = 60_000;

const settings = recorderSettings(readRawEnv());
let ending = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => { ending = true; });

let collector = new Collector(settings);
for (let told = false; !(await collector.start()); told = true) {
  if (!told) console.log('Another recorder is running. This one waits.');
  await collector.stop();
  await Bun.sleep(PASS_EVERY_MS);
  collector = new Collector(settings);
}
console.log('Recording direct access.');

let beaten = 0;
let last = '';
while (!ending) {
  const problems = await collector.pass();
  if (Date.now() - beaten >= BEAT_EVERY_MS) {
    const { state, missing, forward } = await collector.beat();
    beaten = Date.now();
    const now = JSON.stringify({ ...state, switchedOff: missing.length, forward });
    if (now !== last) console.log(now);
    last = now;
  }
  if (problems.length > 0) console.error(`Cannot be read: ${problems.join(', ')}`);
  await Bun.sleep(PASS_EVERY_MS);
}
await collector.stop();
