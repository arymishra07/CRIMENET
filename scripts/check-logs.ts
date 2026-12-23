/**
 * Looks for the secrets of one settings file in log files, by their exact values. Prints names and places, never a
 * value. It finds what is in the settings file and nothing else; Gitleaks looks for other kinds of keys.
 *
 *   bun scripts/check-logs.ts <settings file> <log file or folder>...
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SECRET_NAME = /(KEY|KEY_ID|SECRET|SECRETS|TOKEN|PASSWORD|PEPPER|DATABASE_URL)$/;

/** Name to the ways its value could be written. Short values would be found everywhere. */
export function secretsOf(settings: string): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const line of settings.split(/\r?\n/)) {
    const [, name, given] = /^([A-Z0-9_]+)=(.*)$/.exec(line) ?? [];
    const value = given?.trim().replace(/^(["'])(.*)\1$/, '$2') ?? '';
    if (!name || !SECRET_NAME.test(name) || value.length < 12) continue;
    // Of a list `2:<value>,1:<value>` each value counts.
    const values = name.endsWith('SECRETS') ? value.split(',').map((one) => one.replace(/^\s*\d+:/, '')) : [value];
    found.set(name, values.flatMap((one) => [one, encodeURIComponent(one), Buffer.from(one).toString('base64')]));
  }
  return found;
}

export function leaksIn(text: string, secrets: Map<string, string[]>): Array<{ line: number; name: string }> {
  return text.split('\n').flatMap((content, index) =>
    [...secrets].filter(([, forms]) => forms.some((form) => content.includes(form))).map(([name]) => ({ line: index + 1, name })));
}

const filesIn = (path: string): string[] => (statSync(path).isDirectory() ? readdirSync(path).flatMap((name) => filesIn(join(path, name))) : [path]);

if (import.meta.main) {
  const [settingsFile, ...places] = process.argv.slice(2);
  if (!settingsFile || places.length === 0) {
    console.error('Give a settings file and at least one log file or folder.');
    process.exit(1);
  }
  const secrets = secretsOf(readFileSync(settingsFile, 'utf8'));
  const files = places.flatMap(filesIn);
  // A check that looked for nothing, or at nothing, must not pass.
  if (secrets.size === 0 || files.every((file) => statSync(file).size === 0)) {
    console.error(`Nothing to check: ${secrets.size} secrets in the settings file, ${files.length} log files.`);
    process.exit(1);
  }
  const leaks = files.flatMap((file) => leaksIn(readFileSync(file, 'utf8'), secrets).map(({ line, name }) => `${file}:${line} holds ${name}`));
  console.log(leaks.length > 0 ? `${leaks.join('\n')}\nSECRETS IN THE LOGS.` : `${files.length} log files, none holds one of the ${secrets.size} secrets.`);
  process.exit(leaks.length > 0 ? 1 : 0);
}
