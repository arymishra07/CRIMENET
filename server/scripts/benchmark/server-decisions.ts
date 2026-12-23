/** Steps about findings, decisions, links between files and recordings. See server-cases.ts. */
import { buffer } from 'node:stream/consumers';
import { drawPages } from '../../test/fixtures/finance/make-documents.js';
import { Officer, until } from '../demo-review/api.js';
import type { Facts } from './rules.js';
import type { Scene } from './scene.js';

interface Pair { invoice: string; reply: string }
const pool = new WeakMap<Scene, Promise<Pair[]>>();
const PAIRS = 11;

/** A new invoice R17 and a new reply, already read. All are uploaded at once, because the job runner reads several at a time. */
async function nextPair(s: Scene): Promise<Pair> {
  if (!pool.has(s)) {
    pool.set(s, (async () => {
      const pairs: Pair[] = [];
      for (let i = 0; i < PAIRS; i++) {
        const [invoice, reply] = [await s.upload(s.officers.inspector, s.cases.review, `invoice-${i}.pdf`, s.fresh('r17.pdf')), await s.upload(s.officers.inspector, s.cases.review, `reply-${i}.pdf`, s.fresh('r17-reply.pdf'))];
        pairs.push({ invoice: invoice.id, reply: reply.id });
      }
      await s.read(...pairs.flatMap(({ invoice, reply }) => [invoice, reply]));
      return pairs;
    })());
  }
  const pair = (await pool.get(s)!).shift();
  if (!pair) throw new Error('More steps ask for a pair of papers than were uploaded.');
  return pair;
}

const compare = (s: Scene, { invoice, reply }: Pair) => s.officers.inspector.post(`/api/cases/${s.cases.review}/financial-comparisons`, { check: 'INVOICE_TOTAL', invoiceFileId: invoice, sourceFileId: reply });
const origin = (s: Scene, { reply }: Pair, state = 'AUTHENTICATED') =>
  s.officers.inspector.post(`/api/cases/${s.cases.review}/evidence/${reply}/authority`, { state, how: 'Invented for the benchmark: nobody was called.' });
const decide = (officer: Officer, id: string, body: object) => officer.post(`/api/findings/${id}/reviews`, { decision: 'ACCEPTED', reason: 'Both pages were read.', expectedReviews: 0, ...body });

async function contradicted(s: Scene) {
  const pair = await nextPair(s);
  await origin(s, pair);
  const { status, data, message } = await compare(s, pair);
  if (!data) throw new Error(`Comparison: ${status} ${message}`);
  return { pair, finding: data };
}
const again = async (s: Scene, id: string) => (await s.officers.inspector.get(`/api/findings/${id}`)).data;
const links = async (s: Scene, caseId: string) => (await s.officers.inspector.get(`/api/cases/${caseId}/source-links`)).data?.links as any[];
const link = (s: Scene, from: string, to: string, kind: string, caseId = s.cases.review) =>
  s.officers.inspector.post(`/api/cases/${caseId}/source-links`, { fromFileId: from, toFileId: to, kind, reason: 'Invented for the benchmark.' });

/** What a link that an officer accepted does to the number of sources behind a finding. */
async function countAfter(s: Scene, kind: string): Promise<Facts> {
  const { pair, finding } = await contradicted(s);
  const made = await link(s, pair.reply, pair.invoice, kind);
  const before = (await again(s, finding.id)).sourceCount.atMost;
  await s.officers.inspector.post(`/api/cases/${s.cases.review}/source-links/${made.data.id}/reviews`, { decision: 'ACCEPTED', reason: 'Invented for the benchmark.', expectedReviews: 0 });
  return { before, after: (await again(s, finding.id)).sourceCount.atMost };
}

const LETTER = ['Kalpanik Freight Office, 9 Harbour Road, Kalpanik Nagar 244903, telephone 9000000044', 'To the owner of the goods that were sent with consignment KF-55120 on 07/05/2026',
  'We carried eleven wooden boxes with a weight of 1,340 kilograms from the port to your store', 'The charge for the carriage is Rs 28,750 and it was paid in cash on delivery by your clerk',
  'Two boxes numbered 4471 and 4478 were wet on one side when they were handed over to us', 'Your clerk signed our book on page 212 and took one copy of this letter for your files'];

export const DECISIONS: Record<string, (scene: Scene) => Promise<Facts>> = {
  'decision-kept-beside-result': async (s) => {
    const { finding } = await contradicted(s);
    const { status } = await decide(s.officers.inspector, finding.id, { decision: 'DISMISSED' });
    const after = await again(s, finding.id);
    return { status, outcomeBefore: finding.outcome, outcomeAfter: after.outcome, decisions: after.reviews.length };
  },
  'decision-without-reason': async (s) => {
    const { finding } = await contradicted(s);
    const [none, blank, word] = [await decide(s.officers.inspector, finding.id, { reason: undefined }), await decide(s.officers.inspector, finding.id, { reason: '   ' }), await decide(s.officers.inspector, finding.id, { decision: 'TRUE' })];
    return { noReason: none.status, blankReason: blank.status, unknownWord: word.status, decisions: (await again(s, finding.id)).reviews.length };
  },
  'decision-not-seen': async (s) => {
    const { finding } = await contradicted(s);
    await decide(s.officers.inspector, finding.id, {});
    const stale = await decide(s.officers.supervisor, finding.id, { decision: 'DISMISSED' });
    const read = await decide(s.officers.supervisor, finding.id, { decision: 'DISMISSED', expectedReviews: 1 });
    const { reviews } = await again(s, finding.id);
    return { stale: stale.status, afterReading: read.status, kept: reviews.map(({ decision }: any) => decision).join(' ') };
  },
  'two-decisions-at-once': async (s) => {
    const { finding } = await contradicted(s);
    const sent = await Promise.all([decide(s.officers.inspector, finding.id, {}), decide(s.officers.supervisor, finding.id, { decision: 'DISMISSED' })]);
    return { stored: sent.filter(({ status }) => status < 300).length, refused: sent.filter(({ status }) => status === 409).length, decisions: (await again(s, finding.id)).reviews.length };
  },
  'origin-withdrawn': async (s) => {
    const { pair, finding } = await contradicted(s);
    await origin(s, pair, 'NOT_CONFIRMED');
    const { data } = await compare(s, pair);
    const late = await decide(s.officers.inspector, finding.id, {});
    return { first: finding.outcome, second: data.outcome, decisionOnReplaced: late.status };
  },
  'same-comparison-again': async (s) => {
    const { pair, finding } = await contradicted(s);
    return { sameResult: (await compare(s, pair)).data.id === finding.id };
  },
  'no-mark-or-verdict': async (s) => {
    const { finding } = await contradicted(s);
    const names = new Set<string>();
    JSON.stringify(finding, (name, value) => (names.add(name), value));
    return { fields: [...names].filter((name) => /score|probab|confidence|guilt|genuine|authentic$|verdict/i.test(name)).join(' ') || 'none' };
  },
  'places-open': async (s) => {
    const { finding } = await contradicted(s);
    let [asked, opened] = [0, 0];
    for (const { claim } of finding.sources) {
      const place = claim?.observations.find((seen: any) => seen.kind === claim.kind)?.locator;
      if (!place?.page) continue;
      asked++;
      const { data } = await s.officers.inspector.get(`/api/evidence/${place.evidenceFileId}/viewer-session`);
      const picture = await s.tile(s.officers.inspector, place.evidenceFileId, data.tokenId, place.page);
      if (picture.ok && Buffer.from(await picture.arrayBuffer()).subarray(1, 4).toString() === 'PNG') opened++;
    }
    return { asked, opened };
  },
  'copy-lowers-the-count': (s) => countAfter(s, 'DERIVED_FROM'),
  'citation-does-not': (s) => countAfter(s, 'CITES'),

  'link-to-itself': async (s) => {
    const { id } = await s.upload(s.officers.inspector, s.cases.second, 'self.pdf', s.fresh('intake-plain.pdf'));
    return { status: (await link(s, id, id, 'DUPLICATE_OF', s.cases.second)).status };
  },
  'link-to-another-case': async (s) => {
    const { id } = await s.upload(s.officers.inspector, s.cases.second, 'here.pdf', s.fresh('intake-plain.pdf'));
    return { status: (await link(s, id, s.otherFile, 'DUPLICATE_OF', s.cases.second)).status };
  },
  'copy-is-proposed': async (s) => {
    const paper = async (lines: string[]) => buffer(drawPages([lines]));
    const first = await s.upload(s.officers.inspector, s.cases.second, 'letter.pdf', await paper(LETTER));
    await s.read(first.id);
    const second = await s.upload(s.officers.inspector, s.cases.second, 'letter-changed.pdf', await paper(LETTER.map((line) => line.replace('28,750', '82,750'))));
    await s.read(second.id);
    const found = await until('no copy was proposed', 30, async () => (await links(s, s.cases.second)).find(({ from, to }) => [from.id, to.id].sort().join() === [first.id, second.id].sort().join())).catch(() => null);
    return { proposed: found !== null, state: found?.state ?? null, numbers: found ? [...found.proposed.likeness.onlyInFrom, ...found.proposed.likeness.onlyInTo].sort().join(' ') : null };
  },

  'frame-in-video': async (s) => {
    const { inspector } = s.officers;
    const video = await s.upload(inspector, s.cases.second, 'street.mp4', s.input('intake-video.mp4'), 'video/mp4');
    const picture = await s.upload(inspector, s.cases.second, 'shot.jpg', s.input('intake-frame.jpg'), 'image/jpeg');
    await s.read(video.id);
    const search = await until('the frames were not compared', 60, async () => {
      const { data } = await inspector.post(`/api/evidence/${picture.id}/media/frame-candidates`, {});
      return data?.comparedVideos > 0 && data;
    });
    const { data } = await inspector.get(`/api/evidence/${video.id}/media`);
    const [candidate] = data.links;
    const bare = await inspector.post(`/api/evidence/media-links/${candidate?.id}/review`, { decision: 'CONFIRMED' });
    return { found: search.found, state: candidate?.state, second: candidate?.seconds, withoutReason: bare.status };
  },
  'clock-correction': async (s) => {
    const { inspector } = s.officers;
    const sound = await s.upload(inspector, s.cases.second, 'clock.wav', s.input('intake-sound.wav'), 'audio/wav');
    const send = (startsAt: string) => inspector.post(`/api/evidence/${sound.id}/media/clock-corrections`, { startsAt, source: 'Invented seizure memo', reason: 'Invented for the benchmark.' });
    const [bare, whole] = [await send('2026-11-02T14:33:21'), await send('2026-11-02T14:33:21+05:30')];
    return { withoutOffset: bare.status, withOffset: whole.status };
  },
  'locked-file-not-used': async (s) => {
    const pair = await nextPair(s);
    await s.setScanner('absent');
    const { id } = await s.upload(s.officers.inspector, s.cases.review, 'waiting.pdf', s.fresh('r17-reply.pdf'));
    await s.setScanner('says-clean');
    const compared = await compare(s, { ...pair, reply: id });
    const exported = await s.officers.supervisor.post(`/api/cases/${s.cases.review}/export`, { filters: { evidenceIds: [id] } });
    return { compared: compared.status, exported: exported.status };
  },
};
