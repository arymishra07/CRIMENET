/** What docker-compose.yml starts on one computer: the needed services, the rest only when chosen. */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { OPTIONAL_PARTS } from '../src/config/optional-parts.js';

const read = (name: string) => readFileSync(path.join(import.meta.dir, '../..', name), 'utf8').replace(/\r\n/g, '\n');
const file = Bun.YAML.parse(read('docker-compose.yml')) as {
  services: Record<string, { build?: unknown; profiles?: string[]; restart?: string; environment?: Record<string, string>; depends_on?: Record<string, { required?: boolean }> }>;
};
const services = Object.entries(file.services);
const optional = services.filter(([, service]) => service.profiles);

describe('the local stack', () => {
  it('leaves out names, faces and the recorder unless they are chosen', () => {
    expect(optional.map(([name, { profiles }]) => [name, profiles])).toEqual([
      ['ner-service', ['names']], ['face-recognition-service', ['faces']], ['record-collector', ['recorder']],
    ]);
    expect(optional.flatMap(([, { profiles }]) => profiles!).sort()).toEqual([...OPTIONAL_PARTS].sort());
  });

  it('starts without them, and tells the server which are there', () => {
    const left = new Set(optional.map(([name]) => name));
    for (const [name, { depends_on = {} }] of services) {
      for (const [needed, { required }] of Object.entries(depends_on)) {
        if (left.has(needed) && !left.has(name)) expect([name, needed, required]).toEqual([name, needed, false]);
      }
    }
    expect(file.services['server']!.environment!['OPTIONAL_PARTS']).toBe('${COMPOSE_PROFILES:-none}');
  });

  it('does not start by itself with the computer', () => {
    expect(services.filter(([, { restart }]) => restart === 'always' || restart === 'unless-stopped').map(([name]) => name)).toEqual([]);
  });

  it('is started by the script with the same names, which builds every image it needs', () => {
    const script = read('scripts/dev-up.sh');
    const built = [...script.matchAll(/images\+?=\(([^)]*)\)/g)].flatMap(([, names]) => names!.split(' '));
    expect(built.sort()).toEqual(services.filter(([, { build }]) => build).map(([name]) => name).sort());
    for (const [name, { profiles }] of optional) {
      expect(script).toContain(`--${profiles![0]}`);
      expect(script).toContain(`${profiles![0]}:${name}`);
    }
  });
});
