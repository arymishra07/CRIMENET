/** Sends a copy of every record to a second machine inside the network, in the form that log servers take (RFC 5424 over TCP or TLS). */
import net from 'net';
import tls from 'tls';
import type { ChainedRecord } from '../record-chain.js';
import type { RecorderSettings } from './settings.js';

const LOG_AUDIT_WARNING = 13 * 8 + 4;

export function syslogMessage(row: ChainedRecord): string {
  const body = JSON.stringify({ ...row, seq: row.seq.toString() });
  const line = `<${LOG_AUDIT_WARNING}>1 ${row.at.toISOString()} crimenet recorder - ${row.kind} - ${body}`;
  return `${Buffer.byteLength(line)} ${line}`;
}

export function sendRecords(to: NonNullable<RecorderSettings['forwardTo']>, rows: ChainedRecord[], timeoutMs = 10_000): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = to.tls ? tls.connect({ host: to.host, port: to.port, servername: net.isIP(to.host) ? undefined : to.host }) : net.connect({ host: to.host, port: to.port });
    const fail = (error: Error) => { socket.destroy(); reject(error); };
    socket.setTimeout(timeoutMs, () => fail(new Error('the second machine does not answer')));
    socket.once('error', fail);
    socket.once(to.tls ? 'secureConnect' : 'connect', () => {
      socket.end(rows.map(syslogMessage).join(''), () => resolve());
    });
  });
}
