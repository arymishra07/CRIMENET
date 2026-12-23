/**
 * Every API path the web client names must be served. The client's generated types cannot catch a
 * raw fetch, or a path that the API description lists and no router implements.
 */
import { describe, it, expect } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';

const serverSrc = join(import.meta.dir, '../src');
const clientRoot = join(import.meta.dir, '../../client');

const read = (path: string) => readFileSync(path, 'utf-8');

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === 'node_modules' || name.startsWith('.') ? [] : walk(path);
    return /\.(ts|tsx)$/.test(name) ? [path] : [];
  });
}

/** Path segments that are parameters, on either side, match anything. */
const segments = (path: string) => path.split('/').filter(Boolean).map((s) => (/^[:{]|\$\{|\*/.test(s) ? '*' : s));

interface Route {
  method: string;
  path: string[];
}

function serverRoutes(): Route[] {
  const index = read(join(serverSrc, 'routes/index.ts'));
  const files = new Map<string, string>();
  for (const m of index.matchAll(/import\s+(?:\{([^}]+)\}|(\w+))\s+from\s+'\.\/([\w.-]+)\.js'/g)) {
    for (const name of (m[1] ?? m[2])!.split(',')) files.set(name.trim(), join(serverSrc, 'routes', `${m[3]}.ts`));
  }

  const routes: Route[] = [];
  for (const mount of index.matchAll(/app\.use\('([^']+)',\s*(\w+)\)/g)) {
    const [, base, router] = mount;
    const file = files.get(router!);
    if (!file) continue;
    const owner = router === 'dashboardRouter' ? '\\w+' : router;
    for (const r of read(file).matchAll(new RegExp(`\\b${owner}\\.(get|post|put|patch|delete)\\(\\s*['"\`]([^'"\`]*)['"\`]`, 'g'))) {
      routes.push({ method: r[1]!.toUpperCase(), path: segments(`${base}/${r[2]}`) });
    }
  }
  return routes;
}

interface Call {
  method: string | null;
  url: string;
  file: string;
}

function clientCalls(): Call[] {
  const files = ['app', 'components', 'features', 'lib', 'hooks']
    .map((d) => join(clientRoot, d))
    .filter((d) => statSync(d, { throwIfNoEntry: false })?.isDirectory())
    .flatMap(walk)
    .filter((f) => !/generated-types|\.test\./.test(f));

  return files.flatMap((file) => {
    const source = read(file);
    return [...source.matchAll(/(?:\.(GET|POST|PUT|PATCH|DELETE)\(\s*)?(['"`])(\/api\/(?!auth\/)[^'"`?\s]*)[^'"`\n]*\2/g)].map((m) => ({
      method: m[1] ?? null,
      url: m[3]!,
      file: file.slice(clientRoot.length + 1).replace(/\\/g, '/'),
    }));
  });
}

function served(routes: Route[], call: Call): boolean {
  const wanted = segments(call.url);
  return routes.some(
    (route) =>
      (!call.method || route.method === call.method) &&
      route.path.length === wanted.length &&
      route.path.every((s, i) => s === '*' || wanted[i] === '*' || s === wanted[i]),
  );
}

describe('client and server agree on the API', () => {
  it('reads both sides', () => {
    expect(serverRoutes().length).toBeGreaterThan(80);
    expect(clientCalls().length).toBeGreaterThan(30);
  });

  it('has a route for every path the client names', () => {
    const routes = serverRoutes();
    const unserved = clientCalls()
      .filter((call) => !served(routes, call))
      .map((call) => `${call.method ?? 'ANY'} ${call.url}  (${call.file})`);
    expect([...new Set(unserved)].sort()).toEqual([]);
  });
});
