/**
 * Reads the log that Postgres writes itself (log_destination = jsonlog):
 * https://www.postgresql.org/docs/17/runtime-config-logging.html#RUNTIME-CONFIG-LOGGING-JSONLOG
 *
 * A statement may hold words of a case. Only its first word and the names of watched tables are taken from it.
 */
import { createHash } from 'crypto';
import type { NewRecord } from '../record-chain.js';
import type { ReadLog } from './store-log.js';

export const MARK_PROGRAM = 'crimenet-mark-';

/** Table names that a statement could mean; anything else is not named. */
const TABLES = [
  'evidence_file', 'evidence_version', 'evidence_artifact', 'evidence_stage_log', 'fir_intake', 'case_fir_choice', 'file_time_reading',
  'collection_statement', 'time_explanation', 'check_run_input', 'check_run', 'claim_observation', 'observation', 'claim', 'finding_source', 'finding',
  'source_relationship', 'review_event', 'download_receipt', 'case_export', 'audit_log', 'ledger_anchor', 'direct_account', 'direct_row_change',
  'direct_record', 'direct_watch', 'stored_file_check', 'outside_change',
];
const COMMANDS = /^(insert|update|delete|truncate|copy|merge|alter|create|drop|grant|revoke|comment|do|with|call|begin|set|reset|security|import|explain|execute|prepare|start|commit)\b/i;
/** What switches recording off, or changes the functions that record. */
const SWITCHES = /\bdisable\s+trigger\b|\bdrop\s+(event\s+)?trigger\b|\balter\s+event\s+trigger\s+\S+\s+(disable|rename|owner)|\balter\s+system\b|session_replication_role|\bevent_triggers\b|\blog_(statement|connections|disconnections|destination|directory|min_\w+|error_\w+)\b|\bfunction\s+\S*(direct_|note_schema)/i;
/** Settings without which the log or the triggers say less. */
const WATCHED_SETTINGS = /^parameter "(log_\w+|logging_collector|session_replication_role|event_triggers)" (changed|removed)/;
const REFUSED = /is append-only|keeps what|_is_a_receipt|_stay|permission denied for (table|function|schema)|must be owner of/;

interface LogLine {
  timestamp?: string; user?: string; dbname?: string; remote_host?: string; session_id?: string;
  error_severity?: string; message?: string; application_name?: string; backend_type?: string;
}

function timeOf(line: LogLine): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2}(?:\.\d+)?) (UTC|GMT)$/.exec(line.timestamp ?? '');
  return m ? new Date(`${m[1]}T${m[2]}Z`) : null;
}

const tablesIn = (statement: string) => TABLES.filter((name) => new RegExp(`(?<![\\w])${name}(?![\\w])`, 'i').test(statement));

/** The statement itself is dropped here. */
function readStatement(statement: string) {
  const bare = statement.replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, ' ');
  const commands = bare.split(';').map((part) => COMMANDS.exec(part.trim())?.[1]?.toUpperCase()).filter((word) => word !== undefined);
  return { commands: [...new Set(commands)].slice(0, 10), tables: tablesIn(bare), switches: SWITCHES.test(bare) };
}

type Read = Pick<NewRecord, 'kind' | 'target' | 'result' | 'detail'>;

function readMessage(message: string, line: LogLine): Read | null {
  if (/^starting PostgreSQL /.test(message)) return { kind: 'STARTED' };
  const setting = WATCHED_SETTINGS.exec(message);
  if (setting) return { kind: 'SETTING', target: setting[1]! };
  if (!line.user) return null;
  if (/^connection authorized: /.test(message)) return { kind: 'CONNECTED' };
  if (/^disconnection: /.test(message)) return { kind: 'DISCONNECTED' };
  if (line.error_severity === 'FATAL' && /authentication failed|no pg_hba\.conf entry|role ".*" (does not exist|is not permitted to log in)/.test(message)) return { kind: 'SIGN_IN_FAILED', result: 'REFUSED' };
  if (line.error_severity === 'ERROR' && REFUSED.test(message)) return { kind: 'REFUSED', target: tablesIn(message)[0] ?? null, result: 'REFUSED' };
  const statement = /^(?:statement|execute [^:]*|fastpath function call): ([\s\S]*)$/.exec(message);
  if (!statement) return null;
  const { commands, tables, switches } = readStatement(statement[1]!);
  return { kind: 'STATEMENT', target: tables[0] ?? null, detail: { commands, tables, ...(switches ? { switches } : {}) } };
}

/**
 * `own` says whether account and program are the application or the recorder itself. Their sign-ins are left out: there
 * are thousands, and none of them is direct access. Anybody can choose a program name, so the account has to fit too.
 */
export function readDatabaseLog(text: string, database: string, own: (account: string, program: string) => boolean, ref: (offset: number) => string): ReadLog {
  const out: ReadLog = { records: [], marks: [], used: 0, lastAt: null };
  for (let at = 0, end = text.indexOf('\n'); end !== -1; at = end + 1, end = text.indexOf('\n', at)) {
    out.used = end + 1;
    let line: LogLine;
    try {
      line = JSON.parse(Buffer.from(text.slice(at, end), 'latin1').toString('utf8')) as LogLine;
    } catch {
      out.records.push({ source: 'DATABASE_LOG', kind: 'UNREADABLE', at: out.lastAt ?? new Date(), detail: { bytes: end - at }, sourceRef: ref(at) });
      continue;
    }
    const time = timeOf(line);
    if (!time) continue;
    out.lastAt = time;
    // The program is named at sign-in only in the text of the message; later it is a field of its own.
    const program = /^connection authorized: .*?\bapplication_name=(.*?)(?: SSL enabled| GSS |$)/.exec(line.message ?? '')?.[1] ?? line.application_name ?? '';
    if (line.dbname && line.dbname !== database) continue;
    const read = readMessage(line.message ?? '', line);
    if (!read) continue;
    if (['CONNECTED', 'DISCONNECTED'].includes(read.kind) && own(line.user!, program)) {
      if (read.kind === 'CONNECTED' && program.startsWith(MARK_PROGRAM)) out.marks.push({ mark: program.slice(MARK_PROGRAM.length), at: time });
      continue;
    }
    out.records.push({
      source: 'DATABASE_LOG', at: time, account: line.user ?? null, program: program || null,
      address: line.remote_host === '[local]' ? null : line.remote_host ?? null, ...read,
      detail: { ...read.detail, ...(line.session_id ? { session: line.session_id } : {}) }, sourceRef: ref(at),
    });
  }
  return out;
}

export const refOf = (log: string, id: string) => (offset: number) => createHash('sha256').update(`${log}:${id}:${offset}`).digest('hex').slice(0, 40);
