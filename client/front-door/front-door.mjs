/**
 * What a browser meets first. A request to /api goes to the server as a stream, everything else to the web app.
 *
 * Next.js can forward too, but it keeps every request in memory, cuts it after 10 MB and gives up on an answer after 30
 * seconds. A video of ten seconds never arrived that way.
 */
import { Agent, createServer, request as overHttp } from 'node:http';
import { Agent as SecureAgent, request as overHttps } from 'node:https';

/** Between two bytes, in either direction. The server works on some answers for several minutes. */
const SILENCE_MS = 30 * 60_000;
/** They belong to one connection, not to the message. */
const OF_THE_CONNECTION = ['connection', 'keep-alive', 'proxy-authenticate', 'proxy-authorization', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade', 'expect'];

function passedOn(headers) {
  const kept = { ...headers };
  const named = String(headers.connection ?? '').split(',').map((name) => name.trim().toLowerCase()).filter(Boolean);
  for (const name of [...OF_THE_CONNECTION, ...named]) delete kept[name];
  return kept;
}

/** `/api/telemetry` is answered by the web app itself. */
const isForServer = (url) => /^\/api(?:[/?]|$)/.test(url) && !/^\/api\/telemetry(?:[/?]|$)/.test(url);

function forward(req, res, target, headers) {
  const [send, Lines] = target.protocol === 'https:' ? [overHttps, SecureAgent] : [overHttp, Agent];
  // One connection for each request: a kept one may be closed by the other side in the same moment, and a body cannot be
  // sent twice. It is still announced as one to keep, or the server hangs up on a sender whose file it refuses half way.
  const line = new Lines({ keepAlive: true });
  const onward = send(new URL(req.url, target), {
    method: req.method,
    headers: { ...passedOn(req.headers), ...headers },
    agent: line,
    timeout: SILENCE_MS,
  });
  onward.on('close', () => line.destroy());

  onward.on('response', (answer) => {
    res.writeHead(answer.statusCode ?? 502, answer.statusMessage, passedOn(answer.headers));
    answer.pipe(res);
    answer.on('error', () => res.destroy());
  });
  onward.on('timeout', () => onward.destroy(new Error('silent')));
  onward.on('error', () => {
    req.unpipe(onward);
    if (res.headersSent || res.destroyed) return void res.destroy();
    // The rest of an upload is read and dropped, because a browser only listens after it has sent everything.
    req.resume();
    res.writeHead(503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ success: false, message: 'The server does not answer just now. Try again in a moment.' }));
  });
  // Somebody closed the page: the server need not go on.
  res.on('close', () => { if (!res.writableFinished) onward.destroy(); });
  req.on('error', () => onward.destroy());
  req.pipe(onward);
}

/** `server` and `web` are addresses such as http://server:4000. */
export function frontDoor({ server, web }) {
  const targets = { server: new URL(server), web: new URL(web) };
  const door = createServer((req, res) => {
    // A full address or another form of it is nothing a browser sends here.
    if (!req.url?.startsWith('/') || req.url.startsWith('//')) {
      res.writeHead(400).end();
      return;
    }
    if (isForServer(req.url)) forward(req, res, targets.server, { host: targets.server.host, 'x-forwarded-host': req.headers.host ?? '' });
    else forward(req, res, targets.web, {});
  });
  // A large file over a slow line may take longer than the five minutes Node allows.
  door.requestTimeout = 0;
  door.timeout = SILENCE_MS;
  return door;
}
