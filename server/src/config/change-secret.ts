/**
 * What changing a secret does to the text of a settings file. Pure: no file access, and no message
 * holds a value. scripts/change-secret.ts asks, makes the copy and writes.
 */
import { randomBytes } from 'node:crypto';

export type Change = 'sign-in' | 'service add' | 'service remove';

/** Nothing can be done with this file. The message names settings, never values. */
export class CannotChange extends Error {}

export interface Planned {
  text: string;
  /** What will be different in the file, by name. */
  sets: string[];
  /** What it means for people and services, and what to do next. */
  says: string[];
}

const KEYS: Record<Change, string[]> = {
  'sign-in': ['BETTER_AUTH_SECRET', 'BETTER_AUTH_SECRETS', 'BETTER_AUTH_SECRET_SET_ON'],
  'service add': ['INTERNAL_SERVICE_KEY', 'INTERNAL_SERVICE_KEY_PREVIOUS', 'AADHAAR_MATCH_KEY'],
  'service remove': ['INTERNAL_SERVICE_KEY', 'INTERNAL_SERVICE_KEY_PREVIOUS', 'AADHAAR_MATCH_KEY'],
};
const COMPOSE = '  (a private installation adds its -f and --env-file to each docker compose command)';
const RECEIVERS = ['ledger-service', 'ner-service', 'face-recognition-service', 'document-analysis-service'];

/** `2:<value>,1:<value>`, newest first. Null when it is written wrongly. */
export function readSecretList(list: string): Array<{ version: number; value: string }> | null {
  const secrets = list.split(',').map((entry) => {
    const [, version, value] = /^(\d{1,6}):(\S{32,})$/.exec(entry.trim()) ?? [];
    return { version: Number(version), value: value ?? '' };
  });
  const wrong = secrets.some(({ value }) => !value) || new Set(secrets.map(({ version }) => version)).size !== secrets.length;
  return wrong ? null : secrets;
}

/** The lines of the file, with the settings of one change read from them. */
class SettingsFile {
  private readonly lines: string[];
  private readonly end: string;
  private readonly at = new Map<string, number>();

  constructor(text: string, keys: string[]) {
    this.end = text.includes('\r\n') ? '\r\n' : '\n';
    this.lines = text.split(/\r?\n/);
    this.lines.forEach((line, index) => {
      const name = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=/.exec(line)?.[1];
      if (!name) return;
      if (keys.some((key) => name === `${key}_FILE`) && line.split('=')[1]!.trim()) {
        throw new CannotChange(`${name} is set, so the value is in a file of its own. Change that by hand, as README-DEPLOY.md says.`);
      }
      if (!keys.includes(name)) return;
      if (this.at.has(name)) throw new CannotChange(`${name} stands in the file twice. Remove one line first.`);
      this.at.set(name, index);
    });
    for (const key of this.at.keys()) {
      if (!/^\S*$/.test(this.get(key)) || /["'#]/.test(this.get(key))) throw new CannotChange(`${key} has a space, a quotation mark or a # in its value. Write it as ${key}=<value> first.`);
    }
  }

  get(key: string): string {
    const index = this.at.get(key);
    return index === undefined ? '' : this.lines[index]!.slice(this.lines[index]!.indexOf('=') + 1).trim();
  }

  /** Writes over the line that is there, or adds one under `after`. */
  set(key: string, value: string, after: string): void {
    const index = this.at.get(key);
    if (index !== undefined) {
      this.lines[index] = `${key}=${value}`;
      return;
    }
    const place = this.at.get(after)! + 1;
    this.lines.splice(place, 0, `${key}=${value}`);
    for (const [other, line] of this.at) if (line >= place) this.at.set(other, line + 1);
    this.at.set(key, place);
  }

  toString(): string {
    return this.lines.join(this.end);
  }
}

const day = (now: Date) => now.toISOString().slice(0, 10);

function newSignInSecret(file: SettingsFile, make: () => string, now: Date): Omit<Planned, 'text'> {
  if (file.get('BETTER_AUTH_SECRET').length < 16) throw new CannotChange('BETTER_AUTH_SECRET is not set or too short. This is not a complete settings file.');
  const present = file.get('BETTER_AUTH_SECRETS');
  const list = present ? readSecretList(present) : [];
  if (!list) throw new CannotChange('BETTER_AUTH_SECRETS is not written as <number>:<value>, comma separated, each number once and each value at least 32 characters.');
  if (list.some(({ version }, index) => index > 0 && version > list[index - 1]!.version)) {
    throw new CannotChange('BETTER_AUTH_SECRETS does not have the newest number in front, so it is not clear which value is in use.');
  }
  const next = (list[0]?.version ?? 0) + 1;
  file.set('BETTER_AUTH_SECRETS', [`${next}:${make()}`, ...(present ? [present] : [])].join(','), 'BETTER_AUTH_SECRET');
  file.set('BETTER_AUTH_SECRET_SET_ON', day(now), 'BETTER_AUTH_SECRETS');
  const kept = [...list.map(({ version }) => `number ${version}`), 'BETTER_AUTH_SECRET'];
  return {
    sets: [`BETTER_AUTH_SECRETS (a new value in front, number ${next})`, 'BETTER_AUTH_SECRET_SET_ON (today)'],
    says: [
      `Kept, because stored authenticators may still need them: ${kept.join(', ')}.`,
      'Everybody has to sign in again. Authenticators and backup codes keep working.',
      'After this, restart every copy of the server together: docker compose up -d --no-deps server',
      COMPOSE,
      'README-DEPLOY.md, "Changing the sign-in secret", says when an old value can go.',
    ],
  };
}

function addServiceKey(file: SettingsFile, make: () => string): Omit<Planned, 'text'> {
  const present = file.get('INTERNAL_SERVICE_KEY');
  if (present.length < 32) throw new CannotChange('INTERNAL_SERVICE_KEY is not set or shorter than 32 characters.');
  if (file.get('INTERNAL_SERVICE_KEY_PREVIOUS')) {
    throw new CannotChange('INTERNAL_SERVICE_KEY_PREVIOUS is still set: a change is open. Finish it with: bun scripts/change-secret.ts service remove');
  }
  const firstChange = !file.get('AADHAAR_MATCH_KEY');
  file.set('INTERNAL_SERVICE_KEY', make(), 'INTERNAL_SERVICE_KEY');
  file.set('INTERNAL_SERVICE_KEY_PREVIOUS', present, 'INTERNAL_SERVICE_KEY');
  // Numbers read with the old key are matched by it. A new one would find none of them again.
  if (firstChange) file.set('AADHAAR_MATCH_KEY', present, 'INTERNAL_SERVICE_KEY_PREVIOUS');
  return {
    sets: [
      'INTERNAL_SERVICE_KEY (a new value)', 'INTERNAL_SERVICE_KEY_PREVIOUS (the value in use until now)',
      ...(firstChange ? ['AADHAAR_MATCH_KEY (the value in use until now, so that Aadhaar numbers in old files are still matched)'] : []),
    ],
    says: [
      'Nobody has to sign in again. After this, in this order:',
      COMPOSE,
      ...RECEIVERS.map((name, index) => `  ${index + 1}. docker compose up -d --no-deps --wait ${name}    (then accepts both)`),
      '  5. docker compose up -d --no-deps server    (then sends the new one)',
      '  6. bun scripts/change-secret.ts service remove    and steps 1 to 4 again',
    ],
  };
}

function removeServiceKey(file: SettingsFile): Omit<Planned, 'text'> {
  if (!file.get('INTERNAL_SERVICE_KEY_PREVIOUS')) throw new CannotChange('INTERNAL_SERVICE_KEY_PREVIOUS is not set: no change is open.');
  file.set('INTERNAL_SERVICE_KEY_PREVIOUS', '', 'INTERNAL_SERVICE_KEY');
  return {
    sets: ['INTERNAL_SERVICE_KEY_PREVIOUS (empty)'],
    says: [
      'Do this only after the server was restarted with the new key. A server that still sends the old one is refused after this.',
      'After this, one by one:',
      COMPOSE,
      ...RECEIVERS.map((name, index) => `  ${index + 1}. docker compose up -d --no-deps --wait ${name}`),
    ],
  };
}

export function planChange(text: string, change: Change, now = new Date(), make = () => randomBytes(32).toString('hex')): Planned {
  const file = new SettingsFile(text, KEYS[change]);
  const plan = change === 'sign-in' ? newSignInSecret(file, make, now) : change === 'service add' ? addServiceKey(file, make) : removeServiceKey(file);
  return { ...plan, text: file.toString() };
}
