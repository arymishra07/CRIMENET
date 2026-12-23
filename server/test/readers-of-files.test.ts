/**
 * Who may open the file store. Everything that reads a file gets its working copy, by the id of the file and never by a
 * name in the store, so that no reader can be given the original or a file in quarantine.
 */
import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';

const SRC = new URL('../src/', import.meta.url);
const sources = [...new Bun.Glob('**/*.ts').scanSync(Bun.fileURLToPath(SRC))].map((path) => path.replaceAll('\\', '/')).filter((path) => !/\.test\.ts$|^generated\//.test(path))
  .map((path) => ({ path, text: readFileSync(new URL(path, SRC), 'utf8') }));
/** The files that take one of these names from a module. */
const takes = (module: RegExp, ...names: string[]) => sources
  .filter(({ text }) => [...text.matchAll(/import(?: type)? \{([^}]+)\} from '([^']+)'/g)]
    .some(([, taken, from]) => module.test(from!) && taken!.split(',').some((name) => names.includes(name.trim().split(' ')[0]!))))
  .map(({ path }) => path).sort();

describe('the way to a stored file', () => {
  it('reads bytes from the store in these places only, and no reader is one of them', () => {
    expect(takes(/storage\/object-store\.js$/, 'downloadStream', 'downloadAsBuffer', 'getPresignedDownloadUrl')).toEqual([
      // Puts originals into an export.
      'case-export/package-plan.ts',
      // Compares and hands out finished packages, which are no evidence file.
      'case-export/release.service.ts',
      // Hands out the original.
      'controllers/original-download.controller.ts',
      // Makes the original, and the working copy.
      'evidence/copies/keep-original.ts',
      // Reads the copy without the lock, which the server made of a PDF with a password.
      'evidence/copies/opened-pdf.ts',
      'evidence/copies/working-copy.ts',
      // Compares what is stored with its fingerprint.
      'evidence/evidence-integrity.service.ts',
      // The check of a recording that has just come in, and the virus scan. Both read quarantine.
      'evidence/recording-upload/check-recording.ts',
      'evidence/rescan.service.ts',
      // Reads the rows that the server took from a PDF, which are no evidence file.
      'importers/pdf/kept-table.ts',
      // Hands out finished packages, which are no evidence file.
      'routes/case-export-download.routes.ts',
    ]);
  });

  it('has a client of the store nowhere else', () => {
    expect(sources.filter(({ text }) => text.includes('new S3Client(')).map(({ path }) => path).sort()).toEqual([
      'direct-access/setup/store-admin.ts', 'direct-access/store-reader.ts', 'health/probes.ts', 'storage/object-store.ts', 'storage/parts-store.ts',
    ]);
  });

  it('gives an opened PDF only to those who read its pages', () => {
    expect(takes(/copies\/opened-pdf\.js$/, 'withReadable', 'readReadable')).toEqual(['controllers/evidence.controller.ts', 'evidence/page-readings.ts', 'second-reader/fir-fields.ts']);
  });

  it('names the original to nobody but those who may have it', () => {
    expect(takes(/copies\/working-copy\.js$/, 'originalOf')).toEqual(['case-export/package-plan.ts', 'controllers/original-download.controller.ts']);
  });

  it('gives the services outside the server only what a working copy names', () => {
    const senders = new Set([...takes(/dlp\/watermark\.service\.js$/, 'renderTile'), ...takes(/media-service\.client\.js$/, 'readRecording', 'makePictures', 'viewMoment', 'fingerprintPicture')]);
    expect([...senders].sort()).toEqual(['controllers/evidence.controller.ts', 'controllers/face-image.controller.ts', 'controllers/media.controller.ts', 'evidence/media/frame-match.ts', 'evidence/media/read-media.ts', 'routes/fir.routes.ts']);
    // The cut-out for the second reader goes the same way: one place, and it names the copy.
    const cutters = sources.filter(({ text }) => text.includes('/cut-out`'));
    expect(cutters.map(({ path }) => path)).toEqual(['second-reader/fir-fields.ts']);
    expect([/withReadable\(/.test(cutters[0]!.text), /storageKey: (?!copy\.)/.test(cutters[0]!.text)]).toEqual([true, false]);
    for (const path of senders) {
      const { text } = sources.find((source) => source.path === path)!;
      // The overview is a picture that the server made of a recording, and no copy of it.
      expect([path, /with(?:WorkingCopy|Recording|Readable)\(/.test(text), /storageKey: (?!true|overview\.)/.test(text)]).toEqual([path, true, false]);
    }
  });
});
