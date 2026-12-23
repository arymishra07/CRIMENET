/**
 * MapLibre's worker is a module that imports its sibling, so both files are copied from the
 * installed library into public/ before a build. A committed copy drifts from the library version.
 */
import { copyFileSync, mkdirSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';

const root = fileURLToPath(new URL('..', import.meta.url));
const from = join(root, 'node_modules/maplibre-gl/dist');
const to = join(root, 'public');

mkdirSync(to, { recursive: true });
for (const file of ['maplibre-gl-worker.mjs', 'maplibre-gl-shared.mjs']) {
  copyFileSync(join(from, file), join(to, file));
}
