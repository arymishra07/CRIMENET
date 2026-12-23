/**
 * What really leaves the server. A child process does the work; its proxy is a recording server on 127.0.0.1,
 * so a request to any host arrives here instead of there, and one nobody thought of is seen as well.
 */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';

interface Arrival { host: string; path: string; body: string }
let arrivals: Arrival[] = [];

const vector = [0.25];
/** Just enough of each service for the work to go on to its next request. */
function reply(host: string, url: string, body: string): unknown {
  if (url.endsWith('/embeddings')) return { data: (JSON.parse(body).input as string[]).map((_, index) => ({ index, embedding: vector })) };
  if (url.endsWith('/chat/completions')) {
    const tool = JSON.parse(body).tools?.[0]?.function?.name;
    const message = tool
      ? { role: 'assistant', content: null, tool_calls: [{ id: 't', type: 'function', function: { name: tool, arguments: '{"ok":true}' } }] }
      : { role: 'assistant', content: 'answer' };
    return { id: 'x', object: 'chat.completion', created: 0, model: 'm', choices: [{ index: 0, message, finish_reason: 'stop' }] };
  }
  if (url.includes('/indexes/')) {
    return { name: 'text', dimension: 1, metric: 'cosine', host: `http://${host}`, status: { ready: true, state: 'Ready' }, spec: { serverless: { cloud: 'aws', region: 'r' } }, vector_type: 'dense' };
  }
  if (url.endsWith('/query')) return { matches: [{ id: 'canary-chunk', score: 1, metadata: { chunkId: 'canary-chunk' } }], namespace: '' };
  if (url.endsWith('/vectors/upsert')) return { upsertedCount: 1 };
  if (url.endsWith('/rerank')) return { results: [{ index: 0, score: 1 }] };
  if (url.endsWith('/extract')) return { entities: [], relations: [] };
  if (url.endsWith('/detect-and-embed')) return { engine: 'e', modelVersion: '1', dim: 1, faces: [] };
  if (url.endsWith('/analyze')) return { pages: [{ pageNumber: 1, text: '' }], totalPages: 1 };
  if (url.includes('/e/')) return { ids: ['1'], status: 200 };
  return {};
}

const sink = http.createServer((req, res) => {
  let body = '';
  req.setEncoding('latin1');
  req.on('data', (part: string) => (body += part));
  req.on('end', () => {
    const url = new URL(req.url!, `http://${req.headers.host}`);
    arrivals.push({ host: url.hostname, path: url.pathname + url.search, body });
    // A service inside that sends its caller on to somewhere else.
    if (url.pathname === '/transliterate') return res.writeHead(307, { location: 'http://redirected.outside.example/x' }).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(reply(url.hostname, url.pathname, body)));
  });
});
// An https request asks the proxy for a tunnel first. It gets none, but the attempt counts.
sink.on('connect', (req, socket) => {
  arrivals.push({ host: req.url!.split(':')[0]!, path: 'CONNECT', body: '' });
  socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
});

let proxy = '';
beforeAll(async () => {
  await new Promise<void>((ready) => sink.listen(0, '127.0.0.1', ready));
  proxy = `http://127.0.0.1:${(sink.address() as AddressInfo).port}`;
});
afterAll(() => void sink.close());

const SECRET = 'made-up-value-for-this-test-only-0000';
const providers = (domain: string) => ({
  LLM_BASE_URL: `http://llm.${domain}/v1`, EMBEDDING_BASE_URL: `http://embed.${domain}/v1`, EMBEDDING_DIM: '1',
  RERANKER_PROVIDER: 'http', RERANKER_BASE_URL: `http://rerank.${domain}`,
  VECTOR_STORE: 'pinecone', PINECONE_API_KEY: SECRET, PINECONE_INDEX_NAME: 'text', PINECONE_FACE_INDEX_NAME: 'face', PINECONE_TEST_ADDRESS: `http://vectors.${domain}`,
});
const services = (domain: string) => ({
  NER_SERVICE_URL: `http://ner.${domain}`, FACE_RECOGNITION_SERVICE_URL: `http://face.${domain}`,
  DOCUMENT_ANALYSIS_SERVICE_URL: `http://documents.${domain}`, LEDGER_SERVICE_URL: `http://ledger.${domain}`,
  INNGEST_BASE_URL: `http://queue.${domain}`, INNGEST_EVENT_KEY: SECRET,
});

async function run(settings: Record<string, string>) {
  arrivals = [];
  const child = Bun.spawn({
    cmd: [process.execPath, 'test', '--isolate', './test/egress/canary.scenario.ts'],
    cwd: path.join(import.meta.dir, '..', '..'),
    env: {
      PATH: Bun.env.PATH ?? '', SYSTEMROOT: Bun.env.SYSTEMROOT ?? '', TEMP: Bun.env.TEMP ?? '', CRIMENET_SKIP_DOTENV: 'true', NODE_ENV: 'development',
      HTTP_PROXY: proxy, HTTPS_PROXY: proxy, NO_PROXY: '',
      DATABASE_URL: 'postgresql://u:p@localhost:9/db', BETTER_AUTH_SECRET: SECRET, BETTER_AUTH_URL: 'http://localhost:4000',
      INTERNAL_SERVICE_KEY: SECRET, GATEWAY_SECRET_TOKEN: SECRET, S3_ENDPOINT: 'http://localhost:9', S3_BUCKET: 'b',
      S3_ACCESS_KEY_ID: 'a', S3_SECRET_ACCESS_KEY: SECRET, LLM_API_KEY: SECRET,
      CLAUDE_FEATURES: 'bill-fields', ANTHROPIC_API_KEY: SECRET, CLAUDE_MONTHLY_LIMIT_USD: 'none', WATERMARK_HMAC_SECRET: SECRET, LLM_MAX_RETRIES: '0',
      ...settings,
    },
    stdout: 'pipe', stderr: 'pipe',
  });
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  const line = out.split('\n').find((text) => text.startsWith('OUTCOMES '));
  if (!line) throw new Error(`The child did not finish:\n${out}\n${err}`);
  const outcomes = JSON.parse(line.slice('OUTCOMES '.length)) as Record<string, string>;
  return { outcomes, stopped: Object.keys(outcomes).filter((name) => outcomes[name] !== 'done') };
}

const hosts = () => [...new Set(arrivals.map((arrival) => arrival.host))].sort();
const canariesAt = (host: string) => arrivals.some((arrival) => arrival.host === host && /canary/.test(arrival.path + arrival.body));
const outside = () => hosts().filter((host) => !host.endsWith('.agency.example'));
const SERVICES = ['documents', 'face', 'ledger', 'ner', 'queue'];
const PROVIDERS = ['embed', 'llm', 'rerank', 'vectors'];
const APPROVED = { IN_BOUNDARY_HOSTS: 'agency.example' };

describe('requests that leave the server', () => {
  // Without this one, the empty lists below would prove nothing.
  it('are all seen by the recorder when everything is allowed', async () => {
    const { outcomes, stopped } = await run({ ...providers('outside.example'), ...services('outside.example'), EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS: 'RESTRICTED' });
    for (const name of [...SERVICES, ...PROVIDERS]) expect([name, canariesAt(`${name}.outside.example`)]).toEqual([name, true]);
    expect(hosts()).toContain('api.anthropic.com');
    // The second reader has a rule of its own: a sensitive case is not sent to it even now.
    expect(outcomes['second reader']).toContain('This case is not marked routine');
    expect(stopped.filter((name) => name !== 'transliteration')).toEqual(['second reader']);
  }, 100_000);

  it('do not go to an outside provider when the policy is missing, while the approved services still work', async () => {
    const { outcomes, stopped } = await run({ ...providers('outside.example'), ...services('agency.example'), ...APPROVED, EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS: '' });
    expect(outside()).toEqual([]);
    for (const name of SERVICES) expect([name, canariesAt(`${name}.agency.example`)]).toEqual([name, true]);
    expect(stopped.sort()).toEqual([
      'case chat', 'chat without a case', 'embedding job', 'face vector', 'memory note', 'memory search', 'reranker',
      'search by meaning', 'second reader', 'structured answer', 'vector deletion',
    ]);
    expect(outcomes['case chat']).toContain('Case text is not sent to services outside the network');
  }, 100_000);

  it('reach a model and a vector index inside the network at NONE, and follow no redirect out of it', async () => {
    const { stopped } = await run({ ...providers('agency.example'), ...services('agency.example'), ...APPROVED, EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS: 'NONE' });
    expect(outside()).toEqual([]);
    for (const name of [...SERVICES, ...PROVIDERS]) expect([name, canariesAt(`${name}.agency.example`)]).toEqual([name, true]);
    expect(stopped).toEqual(['second reader']);
  }, 100_000);

  it('do not go out for a sensitive case at ROUTINE, whichever service is asked', async () => {
    await run({ ...providers('outside.example'), ...services('outside.example'), EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS: 'ROUTINE' });
    // Looking an index up names no case, and removing what it already holds is allowed for every case.
    expect([...new Set(arrivals.map((arrival) => arrival.host + arrival.path))].sort()).toEqual([
      'vectors.outside.example/indexes/face', 'vectors.outside.example/indexes/text', 'vectors.outside.example/vectors/delete',
    ]);
  }, 100_000);
});
