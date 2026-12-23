/**
 * Holds what the application answered against what was written down before it was started.
 *
 *   bun scripts/open-case/compare.ts <expected.json> <answers.json> [<result.json>]
 *
 * RIGHT; WRONG: it says something that is not so; NOT FOUND: it is in the files and the application does not give it;
 * NOT POSSIBLE: there is nothing in the application today that could answer. A wrong answer weighs more than a gap.
 */
import { readFileSync, writeFileSync } from 'node:fs';

type State = 'RIGHT' | 'WRONG' | 'NOT FOUND' | 'NOT POSSIBLE';
interface Line { id: string; state: State; what: string; wanted: unknown; got: unknown }
interface Row { phone: 'carry' | 'tracy'; row: number; kind: 'call' | 'message'; from: string; to: string; at: string; seconds?: number }

const [expectedPath, answersPath, resultPath] = process.argv.slice(2) as [string, string, string?];
const expected = JSON.parse(readFileSync(expectedPath, 'utf8')) as { facts: Array<{ id: string; value: any }> };
const answers = JSON.parse(readFileSync(answersPath, 'utf8')) as Record<string, any>;
const wanted = (id: string) => expected.facts.find((fact) => fact.id === id)!.value;
const data = (name: string) => answers[name]?.data;

const lines: Line[] = [];
const say = (id: string, state: State, what: string, want: unknown, got: unknown) => void lines.push({ id, state, what, wanted: want, got });
/** Undefined or null: the application gave nothing. */
const same = (id: string, what: string, want: unknown, got: unknown) =>
  say(id, got === undefined || got === null ? 'NOT FOUND' : JSON.stringify(got) === JSON.stringify(want) ? 'RIGHT' : 'WRONG', what, want, got ?? null);

// ── Every row of the four tables ─────────────────────────────────────────────
interface Event { type: string; title: string; summary?: string; timestamp: string; provenance?: { sourceTitle: string } }
const events = ((data('timeline')?.events ?? []) as Event[]).filter(({ type }) => type === 'call').map((event) => {
  const [from, to] = event.title.split(' to ') as [string, string];
  const [type, seconds] = (event.summary ?? '').split(', ');
  return { from, to, at: event.timestamp, type: type!, seconds: seconds ? Number.parseInt(seconds, 10) : null, file: event.provenance?.sourceTitle ?? '' };
});
const ending = (number: string) => number.slice(-7);
const ZONE = 5.5 * 3_600_000;
const parts = { number: 0, time: 0, kind: 0, direction: 0, seconds: 0 };
for (const row of wanted('records') as Row[]) {
  const file = `${row.phone}-phone-${row.kind}s.csv`;
  const found = events.find((event) => event.file === file && ending(event.from) === ending(row.from) && ending(event.to) === ending(row.to)
    && [0, ZONE].includes(Math.abs(Date.parse(row.at) - Date.parse(event.at))));
  const what = `${row.phone}'s phone, ${row.kind} in row ${row.row}`;
  if (!found) {
    say('records', 'NOT FOUND', what, row, null);
    continue;
  }
  const owner = row.phone === 'carry' ? wanted('whose-number').carry : wanted('whose-number').tracy;
  const wrong: string[] = [];
  const differs = (part: keyof typeof parts, bad: boolean) => { if (bad) { parts[part]++; wrong.push(part); } };
  differs('number', found.from !== row.from || found.to !== row.to);
  differs('time', Date.parse(found.at) !== Date.parse(row.at));
  differs('kind', row.kind === 'message' ? !found.type.startsWith('SMS') : !found.type.startsWith('VOICE'));
  differs('direction', !found.type.endsWith(row.from === owner ? '_MO' : '_MT'));
  differs('seconds', row.kind === 'call' && found.seconds !== (row.seconds ?? null));
  say('records', wrong.length ? 'WRONG' : 'RIGHT', wrong.length ? `${what}: ${wrong.join(', ')}` : what, row, found);
}
const given = wanted('carry-phone-calls') + wanted('carry-phone-messages') + wanted('tracy-phone-calls') + wanted('tracy-phone-messages');
same('records', 'nothing is on record that no phone holds', true, events.length <= given);

// ── Who was in touch with whom ───────────────────────────────────────────────
const contact = (who: string, number: string) => (data(`contacts ${who}`)?.rows ?? []).find((row: any) => row.counterparty === number);
const { carry, tracy, pat, terry } = wanted('whose-number') as Record<string, string>;
/** Undefined: the application does not tell a message from a call here, and gives one number for both. */
const split = (row: any) => (row === undefined ? undefined : row.smsCount === undefined ? { callsAndMessages: row.callCount } : { calls: row.callCount - row.smsCount, messages: row.smsCount });
same('calls-carry-tracy', 'calls and messages between Carry and Tracy', { calls: wanted('calls-carry-tracy'), messages: wanted('messages-carry-tracy') }, split(contact('carry', tracy!)));
same('messages-tracy-pat', 'between Tracy and Pat', { calls: wanted('calls-tracy-pat').length, messages: wanted('messages-tracy-pat') }, split(contact('tracy', pat!)));
same('messages-tracy-terry', 'between Tracy and Terry', { calls: wanted('calls-tracy-terry').length, messages: wanted('messages-tracy-terry') }, split(contact('tracy', terry!)));
same('messages-carry-alex', 'between Carry and the number of Alex', { calls: 0, messages: wanted('messages-carry-alex') }, split(contact('carry', '+12052085299')));
same('calls-carry-pat', 'between Carry and Pat', { calls: wanted('calls-carry-pat').length, messages: 0 }, split(contact('carry', pat!)));
same('numbers-in-both-phones', 'numbers both phones were in touch with', wanted('numbers-in-both-phones'), data('common')?.rows.map((row: any) => row.number).filter((number: string) => ![carry, tracy].includes(number)).sort());

const known = new Set<string>(wanted('numbers-in-the-case'));
const listed = new Set<string>((data('numbers')?.rows ?? []).map((row: any) => row.number));
for (const number of known) say('numbers-in-the-case', listed.has(number) ? 'RIGHT' : 'NOT FOUND', `the number ${number}`, number, listed.has(number) ? number : null);
for (const number of listed) if (!known.has(number)) say('numbers-in-the-case', 'WRONG', `the number ${number}, which no phone holds`, null, number);

const between = events.filter((event) => [event.from, event.to].every((number) => number === carry || number === tracy) && event.file.startsWith('tracy'));
same('days-carry-tracy', 'the days on which they wrote to each other, by Tracy\'s phone', wanted('days-carry-tracy'), between.length ? [...new Set(between.map(({ at }) => at.slice(0, 10)))].sort() : undefined);
say('carry-clock', 'NOT POSSIBLE', 'one phone\'s clock was a day behind the other\'s', wanted('carry-clock'), null);

// ── Whose number it is ───────────────────────────────────────────────────────
const chart = data('chart');
for (const [name, number] of Object.entries(wanted('whose-number') as Record<string, string>)) {
  const phone = chart?.nodes.find((node: any) => node.kind === 'phone' && node.label === number);
  const owner = chart?.links.filter((link: any) => link.kind === 'owns' && link.target === phone?.id).map((link: any) => chart.nodes.find((node: any) => node.id === link.source)?.label);
  say('whose-number', !owner?.length ? 'NOT FOUND' : owner.every((label: string) => label.toLowerCase().includes(name)) ? 'RIGHT' : 'WRONG', `${number} is ${name}`, name, owner?.length ? owner : null);
}

// ── What the reader says about the numbers in the two printed reports, and how many files the list admits to ──
// These two were added after the first run, from facts that were written down before it.
for (const phone of ['carry', 'tracy']) {
  const read = (data(`file ${phone}-phone-report.pdf`)?.entities ?? []) as Array<{ label: string; text: string }>;
  const called = [...new Set(read.filter(({ label, text }) => label === 'bank_account' && known.has(`+${text}`)).map(({ text }) => text))];
  say('numbers-in-reports', !read.length ? 'NOT FOUND' : called.length ? 'WRONG' : 'RIGHT', `${phone}'s report: no telephone number is called a bank account`, [], read.length ? called : null);
}
const files = data('files');
const taken = Object.values(answers.uploads as Record<string, { status: number }>).filter(({ status }) => status === 202).length;
same('file-list', 'how many files the case holds, by the list of files', taken, files && (files.total ?? files.items.length));

// ── Pictures, video, papers ──────────────────────────────────────────────────
const digits = (text: string | null) => (text ?? '').replace(/\D/g, '').slice(0, 14);
const uploads = answers.uploads as Record<string, { status: number; message?: string }>;
for (const [id, folder] of [['pictures-carry-phone', 'pictures-carry-phone'], ['pictures-tracy-phone', 'pictures-tracy-phone'], ['pictures-carry-tablet', 'pictures-carry-tablet']] as const) {
  const handed = (wanted(id).pictures as Array<{ file: string; taken: string | null; lat: number | null }>).filter(({ file }) => uploads[`${folder}/${file}`]);
  const tally = { taken: 0, right: 0, wrong: [] as string[], missing: [] as string[], placed: 0 };
  for (const { file, taken } of handed) {
    if (uploads[`${folder}/${file}`]!.status === 202) tally.taken++;
    const read = (data(`times ${folder}/${file}`)?.file.times ?? []).filter(({ kind }: any) => kind === 'TAKEN').map(({ written }: any) => digits(written));
    if (!taken ? read.length === 0 : read.includes(digits(taken))) tally.right++;
    else (read.length ? tally.wrong : tally.missing).push(file);
  }
  same(id, `${folder}: files taken in`, handed.length, tally.taken);
  say(id, tally.wrong.length ? 'WRONG' : tally.missing.length ? 'NOT FOUND' : 'RIGHT', `${folder}: the time in the picture, or that there is none`, handed.length, { right: tally.right, wrong: tally.wrong, missing: tally.missing });
  const places = handed.filter(({ lat }) => lat !== null).length;
  if (places) say(id, 'NOT POSSIBLE', `${folder}: where ${places} pictures were taken`, places, null);
}
say('security-cameras', 'NOT POSSIBLE', 'seven pictures show the cameras of the gallery', wanted('security-cameras').length, null);

const media = data('media funny video.mp4');
const film = JSON.stringify(media ?? '');
say('video', media ? (/"durationSeconds":17[78]|177\.|178/.test(film) ? 'RIGHT' : 'WRONG') : 'NOT FOUND', 'the video is 178 seconds long', 178, media ? film.slice(0, 1500) : null);
const paper = (name: string) => ({ status: uploads[name]?.status, message: uploads[name]?.message });
say('guard-schedule', uploads['securedownload.pdf']?.status === 202 ? 'RIGHT' : 'NOT FOUND', 'the schedule of the guards is taken in and read', 'read', data('file securedownload.pdf')?.evidence.processingStatus ?? paper('securedownload.pdf'));
say('needs', uploads['needs.txt']?.status === 202 ? 'RIGHT' : 'NOT FOUND', 'needs.txt, which is a PDF, can be opened', 'PDF', paper('needs.txt'));

const unanswered = Object.entries(answers).filter(([, answer]) => typeof answer?.status === 'number' && answer.status >= 400);
const count = (state: State) => lines.filter((line) => line.state === state).length;
const states: State[] = ['RIGHT', 'WRONG', 'NOT FOUND', 'NOT POSSIBLE'];
console.table(Object.fromEntries([...new Set(lines.map(({ id }) => id))].map((id) => [id, Object.fromEntries(states.map((state) => [state, lines.filter((line) => line.id === id && line.state === state).length]))])));
for (const { state, what, got } of lines.filter(({ state }) => state !== 'RIGHT')) console.log(`${state.padEnd(12)} ${what}${got ? `: ${JSON.stringify(got).slice(0, 220)}` : ''}`);
console.log(`\n${states.map((state) => `${state} ${count(state)}`).join(', ')}, of ${lines.length}. Parts that differ in rows: ${JSON.stringify(parts)}`);
const refusals = Map.groupBy(unanswered, ([, { status, message }]) => `${status} ${message}`);
for (const [why, which] of refusals) console.log(`Not answered, ${why}: ${which.length} (${which.slice(0, 4).map(([name]) => name).join(', ')}${which.length > 4 ? ', …' : ''})`);
if (resultPath) writeFileSync(resultPath, JSON.stringify(lines, null, 1));
