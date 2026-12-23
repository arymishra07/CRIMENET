/**
 * What the officers do, step by step, through the HTTP API. Every line printed after an arrow is taken from
 * an answer of the server. No expected result is known here.
 */
import { createHash } from 'node:crypto';
import * as yauzl from 'yauzl';
import { Officer, until, type Answer } from './api.js';
import type { Paper } from './papers.js';
import type { ScannerMode } from './stand-ins.js';

/** What the server answered, for check.ts. */
export interface Results {
  comparisons: Record<string, { status: number; outcome?: string; difference?: string; reasons?: string[]; message: string }>;
  uploads: Record<string, { scanState: string; locked: boolean }>;
  lockedFiles: Record<string, { viewer: number; comparison: number; findings: number }>;
  sourcesOpened: number;
  sourcesAsked: number;
  signature: { bytes: string; coverage: string; changes: string; trust: string; signerAuthority: string };
  decision: { status: number; outcomeAfter: string; reviews: number; staleStatus: number };
  contest: { status: number; answer?: string; because?: string; outcomeAfter: string; own: number; secondOfficer: string; again: number };
  exportWithLockedFiles: number;
  report: { findings: Array<{ outcome: string; ruleId: string; decisions: number }>; filesListed: number; pdf: boolean };
}

const say = (text = '') => console.log(text);
const title = (text: string) => say(`\n== ${text}`);
const answer = (value: unknown) => say(`   -> ${typeof value === 'string' ? value : JSON.stringify(value)}`);

function must(what: string, given: Answer, ...allowed: number[]): any {
  if (!allowed.includes(given.status)) throw new Error(`${what}: the server answered ${given.status} ${given.message}`);
  return given.data;
}

async function entriesOf(zip: Buffer): Promise<Map<string, Buffer>> {
  const found = new Map<string, Buffer>();
  const opened = await yauzl.fromBufferPromise(zip);
  for await (const entry of opened.eachEntry()) {
    const chunks: Buffer[] = [];
    for await (const chunk of await opened.openReadStreamPromise(entry)) chunks.push(chunk as Buffer);
    found.set(entry.fileName, Buffer.concat(chunks));
  }
  return found;
}

export async function play(input: { address: string; papers: Paper[]; late: [Paper, Paper]; setScanner: (mode: ScannerMode) => Promise<void>; keepExport: (zip: Buffer) => void }): Promise<Results> {
  const { address, papers, late, setScanner } = input;
  const inspector = await Officer.signIn(address, 'INSPECTOR');
  const station = (await (await inspector.send('/api/auth/get-session')).json() as any).user.policeStationId;
  const results = { comparisons: {}, uploads: {}, lockedFiles: {}, sourcesOpened: 0, sourcesAsked: 0 } as unknown as Results;

  title('An inspector registers an invented case and uploads the papers');
  const day = new Date(Date.now() - 86_400_000).toISOString();
  const { id: caseId, firNumber } = must('New case', await inspector.post('/api/cases', {
    firNumber: 'DEMO-1', firYear: 2026, policeStationId: station, offenseType: 'Cheating', narrative: 'Invented case for the demo.', occurredAt: day, registeredAt: day,
  }), 201);
  answer(`case ${firNumber} registered`);

  const idOf = new Map<string, string>();
  const upload = async ({ name, bytes }: Paper) => {
    const { results: [stored] } = must(`Upload of ${name}`, await inspector.upload(caseId, name, bytes), 202);
    idOf.set(name, stored.evidenceFileId);
    results.uploads[name] = { scanState: stored.scanState, locked: stored.locked };
    answer({ file: stored.fileName, scanState: stored.scanState, locked: stored.locked });
  };
  for (const paper of papers) await upload(paper);

  title('The job runner has each file read: signatures, text, pages, second reading of the page picture');
  const list = async () => must('File list', await inspector.get(`/api/evidence/cases/${caseId}`), 200).items as any[];
  const read = await until('the files were not read', 240, async () => {
    const items = await list();
    return items.every((item) => ['COMPLETED', 'NEEDS_REVIEW', 'FAILED'].includes(item.processingStatus)) && items;
  });
  for (const item of read.reverse()) {
    const { data } = await inspector.get(`/api/evidence/${item.id}`);
    const signed = data.signatureCheck;
    answer({
      file: item.originalFileName, status: item.processingStatus, pages: item.pageCount, scannedBy: item.scanEngine,
      signatureCheck: signed?.state === 'CHECKED' ? `${signed.report.signatures.length} signature(s)` : signed?.state,
    });
  }

  title('What the signature on the reply for R17 shows');
  const [signature] = (await inspector.get(`/api/evidence/${idOf.get('supplier-reply-r17')}`)).data.signatureCheck.report.signatures;
  const { coverage, bytes, changes, trust, revocation, signer } = signature;
  results.signature = { bytes, coverage: coverage?.state, changes: changes.state, trust: trust.state, signerAuthority: signer?.authority };
  answer({ signer: signer?.name, issuer: signer?.issuer, ...results.signature, revocation: revocation.state });

  const compare = async (name: string, invoice: string, source: string, rounding?: 'EXACT') => {
    const given = await inspector.post(`/api/cases/${caseId}/financial-comparisons`, {
      check: 'INVOICE_TOTAL', invoiceFileId: idOf.get(invoice), sourceFileId: idOf.get(source), ...(rounding && { rounding }),
    });
    const found = given.data;
    results.comparisons[name] = {
      status: given.status, message: given.message, outcome: found?.outcome, difference: found?.detail.arithmetic?.difference.text, reasons: found?.detail.reasons.map((reason: any) => reason.code),
    };
    say(`   ${invoice} against ${source}`);
    if (!found) answer(`${given.status} ${given.message}`);
    else {
      answer(`${found.outcome}  (rule ${found.ruleId}, version ${found.detail.rule.version})`);
      if (found.detail.arithmetic) answer(found.detail.arithmetic.operation);
      for (const { text } of found.detail.reasons) answer(`missing or different: ${text}`);
      for (const { what, values } of found.conflicts) answer(`does not agree: ${what}: ${values.map((value: any) => value.text).join(' / ')}`);
      answer(`next step: ${found.nextStep}`);
    }
    return found;
  };
  const recordOrigin = async (reply: string) => {
    const { state, method, recordedBy } = must('Origin', await inspector.post(`/api/cases/${caseId}/evidence/${idOf.get(reply)}/authority`, {
      state: 'AUTHENTICATED', how: 'Invented for the demo: called the number in the trade register and read the letter back.',
    }), 201);
    say(`   The inspector states where ${reply} comes from`);
    answer({ state, method, recordedBy });
  };

  title('R17: the signature alone does not make the reply the word of the supplier');
  await compare('r17-before-origin', 'invoice-r17', 'supplier-reply-r17');
  await recordOrigin('supplier-reply-r17');
  const contradicted = await compare('r17-reply', 'invoice-r17', 'supplier-reply-r17');

  title('R17: a payment of the same sum decides nothing');
  const payment = await compare('r17-payment', 'invoice-r17', 'payment-r17');

  title('Another supplier, whose reply names the same total');
  await recordOrigin('supplier-reply-kt-204');
  const match = await compare('match', 'invoice-kt-204', 'supplier-reply-kt-204', 'EXACT');

  title('The two papers made from the seed');
  await recordOrigin('supplier-reply-from-seed');
  await compare('from-seed', 'invoice-from-seed', 'supplier-reply-from-seed', 'EXACT');

  title('Opening the exact places behind the R17 result');
  for (const { claim } of contradicted?.sources ?? []) {
    const place = claim?.observations.find((seen: any) => seen.kind === claim.kind)?.locator;
    if (!place) continue;
    results.sourcesAsked++;
    const { tokenId } = must('Viewer', await inspector.get(`/api/evidence/${place.evidenceFileId}/viewer-session`), 200);
    const picture = await inspector.send(`/api/evidence/${place.evidenceFileId}/tile/${place.page}?token=${tokenId}`);
    const bytes = Buffer.from(await picture.arrayBuffer());
    if (picture.ok && bytes.subarray(1, 4).toString() === 'PNG') results.sourcesOpened++;
    answer({ value: claim.kind, page: place.page, rectangle: place.rect?.map(Math.round), picture: `${picture.status} ${picture.headers.get('content-type')}, ${bytes.length} bytes` });
  }

  title('The inspector decides. The result of the rule stays as it was');
  const decide = (id: string, decision: string, reason: string, expectedReviews = 0) => inspector.post(`/api/findings/${id}/reviews`, { decision, reason, expectedReviews });
  const first = await decide(contradicted.id, 'ACCEPTED', 'Both totals were read on the pages. The difference is real and has to be explained by the supplier.');
  const stale = await decide(contradicted.id, 'DISMISSED', 'Decided without having seen the first decision.');
  await decide(payment.id, 'DISMISSED', 'A part payment. It has no bearing on the total.');
  const after = must('Finding', await inspector.get(`/api/findings/${contradicted.id}`), 200);
  results.decision = { status: first.status, staleStatus: stale.status, outcomeAfter: after.outcome, reviews: after.reviews.length };
  answer(`${first.status} ${first.message}`);
  answer(`a second decision by someone who had not seen the first: ${stale.status} ${stale.message}`);
  answer({ outcome: after.outcome, decisions: after.reviews.map(({ decision, reason, reviewer }: any) => ({ decision, reason, by: reviewer.name })), nextStep: after.nextStep });

  title('The inspector does not agree with a result: "2 + 2 = 5"');
  const supervisor = await Officer.signIn(address, 'SUPERVISOR');
  const view = { says: 'CONTRADICTED', reason: 'Invented for the demo: by my sum they differ.', basis: { kind: 'CALCULATION', calculation: '2 + 2 = 5' }, expectedContests: 0 };
  const contested = await inspector.post(`/api/findings/${match.id}/contests`, view);
  const { contest } = must('Contest', contested, 201);
  answer(`the officer says: ${contest.says}. ${contest.basis.text}`);
  for (const { what, found, holds } of contest.recheck?.steps ?? []) answer({ step: what, found, holds });
  answer(contest.recheck ? `${contest.recheck.answer}: ${contest.recheck.because}` : contest.error);
  const second = (officer: Officer) => officer.post(`/api/contests/${contest.id}/second-review`, { answer: 'REFUSED', reason: 'Invented for the demo: 2 + 2 is 4, and both papers name the same total.' });
  const own = await second(inspector);
  answer(`the same officer as second officer: ${own.status} ${own.message}`);
  const settled = must('Second officer', await second(supervisor), 201);
  answer({ secondOfficer: settled.secondOfficer, by: settled.answer.by.name, reason: settled.answer.reason });
  const again = await inspector.post(`/api/findings/${match.id}/contests`, view);
  answer(`the same basis once more: ${again.status} ${again.message}`);
  results.contest = {
    status: contested.status, answer: contest.recheck?.answer, because: contest.recheck?.because, own: own.status, secondOfficer: settled.secondOfficer, again: again.status,
    outcomeAfter: must('Finding', await inspector.get(`/api/findings/${match.id}`), 200).outcome,
  };

  title('The virus scanner fails: once it breaks off, once it is not there');
  for (const [mode, paper] of [['hangs-up', late[0]], ['absent', late[1]]] as const) {
    await setScanner(mode);
    await upload(paper);
    const id = idOf.get(paper.name)!;
    const viewer = await inspector.get(`/api/evidence/${id}/viewer-session`);
    const compared = await inspector.post(`/api/cases/${caseId}/financial-comparisons`, { check: 'INVOICE_TOTAL', invoiceFileId: id, sourceFileId: idOf.get('supplier-reply-r17') });
    const { data } = await inspector.get(`/api/cases/${caseId}/findings?includeReplaced=true&pageSize=100`);
    const findings = data.findings.filter((finding: any) => JSON.stringify(finding.sources).includes(id)).length;
    results.lockedFiles[paper.name] = { viewer: viewer.status, comparison: compared.status, findings };
    answer(`open it: ${viewer.status} ${viewer.message}`);
    answer(`compare it: ${compared.status} ${compared.message}`);
  }

  title('A supervisor exports the case with the report');
  const all = await supervisor.post(`/api/cases/${caseId}/export`, {});
  results.exportWithLockedFiles = all.status;
  answer(`every file: ${all.status} ${all.message}`);
  const evidenceIds = papers.map(({ name }) => idOf.get(name));
  const made = must('Export', await supervisor.post(`/api/cases/${caseId}/export`, { filters: { evidenceIds } }), 201);
  answer({ status: made.status, manifestSha256: made.manifestHash, signed: Boolean(made.ed25519Signature), ledgerEntry: made.ledgerAnchorId });
  const zip = Buffer.from(await (await supervisor.send(`/api/cases/${caseId}/export/${made.id}/download`)).arrayBuffer());
  input.keepExport(zip);
  const entries = await entriesOf(zip);
  const manifest = JSON.parse(entries.get('manifest.json')!.toString());
  const packaged = entries.get(manifest.comparisons.path)!;
  if (createHash('sha256').update(packaged).digest('hex') !== manifest.comparisons.sha256) throw new Error('Export: the results in the package are not the ones the manifest names');
  const { findings, leftOut } = JSON.parse(packaged.toString());
  results.report = {
    findings: findings.map((finding: any) => ({ outcome: finding.outcome, ruleId: finding.ruleId, decisions: finding.decisions.length })),
    filesListed: manifest.files.length, pdf: entries.get('report.pdf')!.subarray(0, 4).toString() === '%PDF',
  };
  answer(`in the package: ${[...entries.keys()].join(', ')}`);
  for (const { outcome, title: about, replaced, decisions } of findings) {
    answer({ outcome, about, ...(replaced && { replaced }), decisions: decisions.map(({ decision, by }: any) => `${decision} by ${by}`) });
  }
  for (const { id, reason } of leftOut) answer(`result ${id} is not in the package: ${reason}`);
  return results;
}
