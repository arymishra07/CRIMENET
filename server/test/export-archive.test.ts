/** Opens the finished package of a case with a protected person and looks for her in every entry. All data is invented. */
import { beforeAll, describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import { secretsIn, unzip, zipOf } from './helpers/archive.js';
import { noStore, workingCopies } from './helpers/working-copies.js';

const NAME = 'Sunita Deshmukh';
const SECRETS = ['Sunita', 'Deshmukh', 'Sonu Tai', 'सुनीता', '9812345678', '50100234567', 'MH12AB1234'];
const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

type Row = Record<string, any>;
const store = new Map<string, Buffer>();
const files: Row[] = [];
const pages: Row[] = [];
let findings: Row[] = [];
let zip = Buffer.alloc(0);
let record: Row = {};
let withoutName = false;

function add(id: string, originalFileName: string, detectedMimeType: string, bytes: Buffer | string, extra: Row = {}) {
  const content = Buffer.from(bytes as string);
  store.set(id, content);
  files.push({
    id, caseId: 'case-1', originalFileName, detectedMimeType, storageKey: id, sizeBytes: BigInt(content.length), sha256Hash: sha256(content), sha512Hash: `512-${id}`,
    scanStatus: 'CLEAN', processingStatus: 'COMPLETED', firStanding: 'NOT_FORM', processingError: null, pageCount: null, ledgerTxId: null, uploadedAt: new Date('2026-01-01T00:00:00Z'),
    version: { documentId: id, version: 1 }, ...extra,
  });
}

const person = () => ({
  id: 'l1', personId: 'p1', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE',
  person: { fullName: withoutName ? null : NAME, aliases: withoutName ? [] : ['Sonu Tai'], isMinor: false, caseLinks: [] },
});
mock.module('../src/lib/db.js', () => ({
  default: {
    case: { findUnique: async () => ({ classification: 'ROUTINE' }), findUniqueOrThrow: async () => ({ occurredAt: new Date('2026-01-01') }) },
    fileTimeReading: { findMany: async () => [] },
    mediaReading: { findMany: async () => [] },
    collectionStatement: { findMany: async () => [{ id: 'c1', evidenceFileId: 'pdf', statedById: 'u1', collectedAt: null, enteredAs: null, collectedBy: NAME, source: `phone of ${NAME}`, createdAt: new Date(0) }] },
    timeExplanation: { findMany: async () => [{ id: 'x1', evidenceFileId: 'pdf', explainedById: 'u1', codes: ['NO_TIME'], explanation: `${NAME} wrote it by hand`, createdAt: new Date(0) }] },
    personCase: { findMany: async () => [person()] },
    personNameReading: { findMany: async () => (withoutName ? [] : [{ personId: 'p1', wording: 'सुनीता' }]) },
    ownership: { findMany: async () => [{ phone: { number: '+919812345678' }, bankAccount: { accountNumber: '50100234567' }, vehicle: { plateNumber: 'MH12AB1234' } }] },
    evidenceFile: { findMany: async () => files },
    evidencePage: { findMany: async ({ where }: Row) => pages.filter((page) => page['evidenceFileId'] === where.evidenceFileId) },
    evidenceStageLog: { findFirst: async () => null },
    user: { findMany: async () => [], findUniqueOrThrow: async () => ({ id: 'sup-1', name: 'Asha Rao', role: 'SUPERVISOR', policeStation: { name: 'Invented station' } }) },
    auditLog: { findMany: async () => [
      { action: 'EVIDENCE_VIEW', createdAt: new Date(0), userId: 'u1', actorType: 'USER', purpose: `Read for ${NAME}`, resourceType: 'evidence', resourceId: 'pdf' },
      { action: 'EVIDENCE_VIEW', createdAt: new Date(0), userId: 'u1', actorType: 'USER', purpose: 'Mail to sunitadeshmukh@example.test', resourceType: 'evidence', resourceId: 'pdf' },
    ] },
    caseExport: {
      create: async ({ data }: Row) => (record = { id: 'export-1', approvedById: null, ...data }),
      updateMany: async ({ data }: Row) => ((record = { ...record, ...data }), { count: 1 }),
      findUniqueOrThrow: async () => record,
    },
  },
}));
mock.module('../src/evidence/copies/working-copy.js', () => workingCopies());
mock.module('../src/storage/object-store.js', () => ({
  ...noStore,
  uploadStream: async (_key: string, body: Readable) => {
    const chunks: Buffer[] = [];
    for await (const chunk of body) chunks.push(Buffer.from(chunk as Buffer));
    zip = Buffer.concat(chunks);
  },
  downloadStream: async (key: string) => Readable.from([store.get(key)!]),
  downloadAsBuffer: async (key: string) => store.get(key)!,
}));
mock.module('../src/ledger/ledger-client.service.js', () => ({ anchorOnLedger: async () => null }));
const record_ = async () => {};
mock.module('../src/audit/audit.service.js', () => ({ audit: { record: record_, recordRead: record_ }, logAuditAction: record_ }));
const { maskForCase } = await import('../src/sensitive/protected-text.js');
mock.module('../src/case-export/export-checks.service.js', () => ({ checksForExport: async () => ({ about: '', files: [] }) }));
mock.module('../src/provenance/provenance-view.service.js', () => ({
  // The real one masks its answer in the same way.
  listFindings: async (caseId: string, { page, pageSize, includeReplaced }: Row) => maskForCase(caseId, {
    includeReplaced, total: findings.length, page, pageSize, findings: findings.slice((page - 1) * pageSize, page * pageSize),
    failedChecks: [{ id: 'run-9', topic: 'invoice-total:pdf:other', method: 'exact-amounts', methodVersion: '1', error: `No account of ${NAME}`, finishedAt: '2026-01-02T00:00:00.000Z', evidenceFileIds: ['pdf'] }],
  }),
}));

const words = (text: string) => text.split(' ').map((word, i) => ({ text: word, x0: i * 50, x1: i * 50 + 40, top: 10, bottom: 20 }));
const page = (evidenceFileId: string, number: number, text: string, textCheck: Row | null) => pages.push({ evidenceFileId, page: number, words: words(text), textCheck });
const agrees = { notCompared: null, same: 3, values: [] };

const finding = (id: string, evidenceFileId: string, at: number | null, value: string, extra: Row = {}) => ({
  id, caseId: 'case-1', ruleId: 'FIN-INVOICE-TOTAL', outcome: 'INCONCLUSIVE', scope: { checked: 'invoice_total', invoiceId: `No. ${id}`, issuer: 'Invented Traders' },
  detail: { rule: { version: '3' }, arithmetic: { operation: `${value} - 0` }, reasons: [{ code: 'TOTAL_UNKNOWN', text: 'The total was not found.', evidenceFileId }] },
  run: { id: `run-${id}`, topic: `t:${id}`, version: 1, method: 'exact-amounts', methodVersion: '3', policyVersion: null, finishedAt: '2026-01-02T00:00:00.000Z', replaced: false },
  basis: 'AS_READ', corrections: [], correctionState: null, decisionInForce: 1, contests: [],
  sourcesReplaced: false, sourceCount: { files: 1, atMost: 1, independence: 'ONE_SOURCE', undecidedCopies: 0 }, nextStep: 'Look at the page.',
  conflicts: [{ what: 'Sum', values: [{ evidenceFileId, text: value, locator: at && { kind: 'page', page: at, rect: null, evidenceFileId, sha256: 'x' } }] }],
  sources: [{ role: 'SUBJECT', observation: { id: `o-${id}`, kind: 'invoice_total', rawValue: value, documentVersion: 1, evidenceFileId, locator: at && { kind: 'page', page: at, rect: null, evidenceFileId, sha256: 'x' } } }],
  reviews: [{ sequence: 1, decision: 'NEEDS_MORE', reason: `Ask ${NAME} again`, secondOfficer: 'NOT_NEEDED', answer: null, reviewer: { id: 'u1', name: 'Ravi' }, createdAt: '2026-01-03T00:00:00.000Z' }], ...extra,
});

async function docx() {
  const w = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  return zipOf([
    ['[Content_Types].xml', '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ['_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/document.xml', `<w:document ${w}><w:body><w:p><w:r><w:t>The buyer ${NAME} paid.</w:t></w:r><w:r><w:rPr><w:vanish/></w:rPr><w:t> Hidden: call 98123 45678.</w:t></w:r></w:p></w:body></w:document>`],
    ['word/comments.xml', `<w:comments ${w}><w:comment w:id="0" w:author="${NAME}"/></w:comments>`],
    ['word/embeddings/note.txt', `Account 50100234567 of ${NAME}`],
    ['docProps/core.xml', `<cp:coreProperties xmlns:cp="x" xmlns:dc="y"><dc:creator>${NAME}</dc:creator></cp:coreProperties>`],
    ['docProps/thumbnail.jpeg', Buffer.from(`JFIF ${NAME}`)],
  ]);
}
async function xlsx() {
  const book = new ExcelJS.Workbook();
  book.creator = NAME;
  const open = book.addWorksheet('Payments');
  open.addRow(['Name', 'Phone', 'Amount', 'Check']);
  open.addRow([NAME, 9812345678, -500.25, '=HYPERLINK("http://127.0.0.1/?"&A2)']);
  open.getCell('C2').note = `Told by ${NAME}`;
  open.getCell('E2').value = { formula: 'A2', result: 'Sunita' };
  book.addWorksheet('Old', { state: 'veryHidden' }).addRow(['MH12AB1234', 'Ramesh Kumar']);
  return Buffer.from(await book.xlsx.writeBuffer());
}

let entries: Map<string, Buffer>;
let manifest: Row;
const fileOf = (id: string) => manifest['files'].find((file: Row) => file['id'] === id);
const textOf = (id: string) => entries.get(fileOf(id).copy.path)!.toString('utf8');
const { WITHHELD } = await import('../src/case-export/export-findings.service.js');
const { createCaseExport } = await import('../src/case-export/case-export.service.js');
async function build() {
  await createCaseExport('case-1', 'sup-1');
  entries = await unzip(zip);
  manifest = JSON.parse(entries.get('manifest.json')!.toString('utf8'));
}

beforeAll(async () => {
  add('pdf', `Statement of ${NAME}.pdf`, 'application/pdf', `%PDF-1.7 /Author (${NAME}) /EmbeddedFiles (${NAME})`, { pageCount: 4 });
  page('pdf', 1, `Bill of ${NAME} total 1,500.00 phone 98123 45678`, agrees);
  page('pdf', 2, `Read from a picture ${NAME}`, { ...agrees, fromPicture: true });
  page('pdf', 3, 'total 1,500.00', { ...agrees, values: [{ status: 'different' }] });
  page('pdf', 4, 'by S u n i t a herself', agrees);
  add('unread', 'unread.pdf', 'application/pdf', '%PDF-1.7 unread', { processingStatus: 'EXTRACTING', pageCount: 1 });
  add('docx', 'letter.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', await docx());
  add('xlsx', 'payments.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', await xlsx());
  add('csv', 'calls.csv', 'text/csv', `name,number\n"Deshmukh, ${NAME}",9812345678\nRamesh Kumar,9000000001\n`);
  add('json', 'export.json', 'application/json', `{"by":"\\u0938\\u0941\\u0928\\u0940\\u0924\\u093e","text":"a\\nDeshmukh","phone":9812345678,"exact":0.1000000000000000000001}`);
  add('png', 'scene.png', 'image/png', `\x89PNG tEXt Author ${NAME}`);
  add('svg', 'plan.svg', 'image/svg+xml', `<svg><desc>${NAME}</desc></svg>`);
  add('sound', 'call.mp3', 'audio/mpeg', `ID3 ${NAME}`);
  add('doc', 'old.doc', 'application/msword', NAME);
  add('coded', 'link.txt', 'text/plain', 'http://127.0.0.1/?q=%E0%A4%B8%E0%A5%81%E0%A4%A8%E0%A5%80%E0%A4%A4%E0%A4%BE');
  add('packed', 'mail.txt', 'text/plain', `Attachment:\n${Buffer.from(`${NAME} `.repeat(40)).toString('base64').replace(/(.{76})/g, '$1\n')}`);
  add('windows', 'old.txt', 'text/plain', Buffer.concat([Buffer.from('Caf'), Buffer.from([0xe9])]));
  add('joined', 'SunitaDeshmukh.txt', 'text/plain', 'Nothing here.');
  add('plain', 'note.txt', 'text/plain', `${NAME} met Ramesh Kumar. Car MH 12 AB 1234, account 50100234567, alias SONU TAI.`);
  findings = [
    finding('f1', 'pdf', 1, `Bill of ${NAME}`), finding('f2', 'pdf', 2, 'A value from a picture'), finding('f3', 'png', null, 'A value from a photo'),
    finding('f4', 'plain', null, 'Mail to sunitadeshmukh@example.test'), finding('f5', 'pdf', null, 'A value without a page'),
    finding('f6', 'plain', null, 'An older reading', { run: { ...finding('f6', 'plain', null, '').run, replaced: true } }),
  ];
  await build();
});

describe('the finished package', () => {
  it('names nobody who is protected, in any entry, however deep', async () => {
    for (const [name, content] of [...entries, ['the names of the entries', Buffer.from([...entries.keys()].join('\n'))] as const]) {
      expect([name, await secretsIn(content, SECRETS)]).toEqual([name, []]);
    }
    expect(await secretsIn(zip, SECRETS)).toEqual([]);
  });

  it('is looked through by a search that does find her in the originals', async () => {
    for (const id of ['pdf', 'docx', 'xlsx', 'csv', 'png', 'svg', 'sound', 'plain']) expect([id, await secretsIn(store.get(id)!, SECRETS)]).not.toEqual([id, []]);
    const { generatePdfReport } = await import('../src/case-export/export-pdf.service.js');
    const report = await generatePdfReport({ manifest: { ...manifest, caseId: NAME } as never, anchor: { manifestHash: 'x', ledgerEntryId: null, ledgerSeq: null, entryHash: null }, results: {} as never });
    expect(await secretsIn(report, SECRETS)).toEqual(['Sunita', 'Deshmukh']);
  });

  it('holds plain text and tables only, and no byte-for-byte original', () => {
    const originals = files.map((file) => file['sha256Hash']);
    for (const [name, content] of entries) {
      expect(name).toMatch(/^(manifest\.json|anchor\.json|report\.pdf|comparisons\.json|evidence\/[^/]+\.(txt|csv))$/);
      expect(originals).not.toContain(sha256(content));
    }
    expect([...entries.keys()].filter((name) => name.startsWith('evidence/'))).toHaveLength(7);
  });

  it('says for every file what became of it', () => {
    expect(Object.fromEntries(manifest['files'].map((file: Row) => [file['id'], file['leftOut']?.code ?? file['copy'].path]))).toEqual({
      pdf: 'evidence/Statement of [Protected person 1].pdf.txt', unread: 'NOT_READ', docx: 'evidence/letter.docx.txt', xlsx: 'evidence/payments.xlsx.csv',
      csv: 'evidence/calls.csv', json: 'evidence/export.json.txt', png: 'PICTURE', svg: 'PICTURE', sound: 'RECORDING', doc: 'OLD_FORMAT', coded: 'STILL_NAMED',
      packed: 'EMBEDDED_DATA', windows: 'UNREADABLE', joined: 'evidence/file 14.txt', plain: 'evidence/note.txt',
    });
    expect(fileOf('pdf')).toMatchObject({ copy: { pages: [1] }, pagesLeftOut: [{ page: 2, code: 'FROM_PICTURE' }, { page: 3, code: 'DIFFERS' }, { page: 4, code: 'STILL_NAMED' }] });
    expect(fileOf('pdf').copy.notCarriedOver).toContain('attached files');
    expect(JSON.stringify(manifest)).not.toContain('storageKey');
  });

  it('keeps what does not have to go', () => {
    expect(textOf('plain')).toContain('[Protected person 1] met Ramesh Kumar. Car [Protected number], account [Protected number]');
    expect(textOf('pdf')).toContain('--- Page 1 of 4 ---\nBill of [Protected person 1] total 1,500.00 phone [Protected number]');
    expect(textOf('docx')).toContain('Hidden: call [Protected number].');
    expect(textOf('json')).toContain('0.1000000000000000000001');
    expect(textOf('csv').split('\n').slice(0, 3)).toEqual(['row', '1,name,number', '2,"[Protected person 1], [Protected person 1]",[Protected number]']);
  });

  it('keeps a table a table, and never a formula', () => {
    const rows = textOf('xlsx').split('\n');
    expect(rows[2]).toStartWith('Payments,2,[Protected person 1],[Protected number],-500.25,"\'=HYPERLINK(');
    expect(rows[2]).toEndWith('[Protected person 1]');
    expect(rows[3]).toBe('Old (hidden sheet),1,[Protected number],Ramesh Kumar');
  });

  it('fixes each copy and the comparisons by a fingerprint in the signed list', () => {
    for (const file of manifest['files']) if (file.copy) expect(sha256(entries.get(file.copy.path)!)).toBe(file.copy.sha256);
    expect(sha256(entries.get('comparisons.json')!)).toBe(manifest['comparisons'].sha256);
    expect(manifest).toMatchObject({ version: '2.0', approval: null, redaction: { version: '2' }, comparisons: { count: 5, leftOut: 1, failedChecks: 1 } });
    expect(manifest['chainOfCustody'].map((event: Row) => event['details'])).toEqual(['Read for [Protected person 1]', '[Left out: it may name a protected person]']);
  });
});

describe('the comparisons in a package', () => {
  const results = () => JSON.parse(entries.get('comparisons.json')!.toString('utf8'));

  it('hold values with places, versions, conflicts, what is missing, decisions and failed checks', () => {
    const { findings: shown, failedChecks } = results();
    const file = 'Statement of [Protected person 1].pdf.txt';
    expect(shown.find((one: Row) => one['id'] === 'f1')).toMatchObject({
      title: 'Total of invoice No. f1, revision not known, Invented Traders', ruleVersion: '3', run: { id: 'run-f1', methodVersion: '3' }, calculation: 'Bill of [Protected person 1] - 0',
      sources: [{ value: 'Bill of [Protected person 1]', file, place: 'page 1', locator: { page: 1 }, sha256: fileOf('pdf').sha256Hash }],
      conflicts: [{ what: 'Sum', values: [{ value: 'Bill of [Protected person 1]', file, place: 'page 1' }] }],
      missing: [`${file}: The total was not found.`], decisions: [{ decision: 'NEEDS_MORE', reason: 'Ask [Protected person 1] again', by: 'Ravi' }], nextStep: 'Look at the page.',
    });
    expect(failedChecks).toEqual([{ error: 'No account of [Protected person 1]', at: '2026-01-02T00:00:00.000Z', files: [file] }]);
  });

  it('keep a result that rests on a page or file whose text is not there, without what was read from it', () => {
    const { findings: shown, leftOut, findingsLeftOut } = results();
    expect(shown.map((one: Row) => one['id'])).toEqual(['f1', 'f2', 'f3', 'f5', 'f6']);
    for (const id of ['f2', 'f3', 'f5']) {
      const one = shown.find((found: Row) => found['id'] === id);
      expect(one).toMatchObject({ outcome: 'INCONCLUSIVE', title: 'Total of an invoice', calculation: WITHHELD, sources: [{ value: WITHHELD }], conflicts: [{ values: [{ value: WITHHELD }] }] });
      expect(JSON.stringify(one)).not.toMatch(/A value|Invented Traders|No\. f/);
    }
    expect(shown.at(-1)).toMatchObject({ id: 'f6', replaced: true });
    expect(leftOut.map((one: Row) => [one['id'], one['code']])).toEqual([['f4', 'STILL_NAMED']]);
    expect(findingsLeftOut).toBe(0);
  });

  it('come out the same for the same inputs, in whatever order the database gives them', async () => {
    const before = entries.get('comparisons.json')!;
    findings.reverse();
    await build();
    expect(entries.get('comparisons.json')!.equals(before)).toBe(true);
  });
});

describe('a protected person without a name on record', () => {
  it('keeps every file out, because nobody can tell whether it names them', async () => {
    withoutName = true;
    await build();
    withoutName = false;
    expect(manifest['files'].filter((file: Row) => file['copy'])).toEqual([]);
    expect(fileOf('plain').leftOut.code).toBe('NAME_NOT_ON_RECORD');
    expect(manifest['comparisons'].count).toBe(0);
  });
});
