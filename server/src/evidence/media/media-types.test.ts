/** The files of `document-analysis-service/samples` are the ones its reader is tested with: both sides have to name them alike. */
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { recordingIn, RECORDINGS } from './media-types.js';

const SAMPLES = join(import.meta.dir, '../../../../document-analysis-service/samples');
const kinds: Record<string, string> = {
  '3gp.3gp': 'video/3gpp', 'aac.aac': 'audio/aac', 'aiff.aiff': 'audio/aiff', 'amr-wide.amr': 'audio/amr', 'amr.amr': 'audio/amr', 'av1.webm': 'video/webm',
  'avi.avi': 'video/x-msvideo', 'caf.caf': 'audio/x-caf', 'camcorder.m2ts': 'video/mp2t', 'camera.ts': 'video/mp2t', 'flac.flac': 'audio/flac', 'flv.flv': 'video/x-flv',
  'gsm.wav': 'audio/wav', 'h264.avi': 'video/x-msvideo', 'h265.mp4': 'video/mp4', 'long.wav': 'audio/wav', 'm4a.m4a': 'audio/mp4', 'mkv.mkv': 'video/x-matroska',
  'mov.mov': 'video/quicktime', 'mp3.mp3': 'audio/mpeg', 'mp4.mp4': 'video/mp4', 'mpeg.mpg': 'video/mpeg', 'ogv.ogv': 'video/ogg', 'raw.h264': 'video/h264',
  'raw.h265': 'video/h265', 'raw.mpv': 'video/mpeg', 'voice-note.ogg': 'audio/ogg', 'vorbis.ogg': 'audio/ogg', 'webm.webm': 'video/webm', 'wma.wma': 'audio/x-ms-wma',
  'wmv.wmv': 'video/x-ms-wmv',
};

describe('the kinds of recordings', () => {
  test('every sample is named here, and carries an ending that its kind promises', () => {
    const files = readdirSync(SAMPLES).filter((name) => !/\.(py|md)$/.test(name));
    expect(files.sort()).toEqual(Object.keys(kinds).sort());
    for (const [name, kind] of Object.entries(kinds)) expect(RECORDINGS[kind]?.names).toContain(extname(name));
  });

  test.each(Object.entries(kinds))('%s is %s', (name, kind) => {
    expect(recordingIn(readFileSync(join(SAMPLES, name)).subarray(0, 4096))).toBe(kind);
  });
});
