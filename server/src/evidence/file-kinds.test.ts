/** Files as phones, web pages, scanners and recorders really make them: the content decides, and a refusal says what to do. */
import { describe, expect, test } from 'bun:test';
import { kindOfFile, nameNote } from './file-kinds.js';

const bytes = (...parts: Array<string | number[] | number>) =>
  Buffer.concat(parts.map((part) => (typeof part === 'number' ? Buffer.alloc(part) : typeof part === 'string' ? Buffer.from(part, 'latin1') : Buffer.from(part))));
const box = (brand: string) => bytes([0, 0, 0, 24], `ftyp${brand}`, 4, 'isom', 200);
const jpeg = bytes([0xff, 0xd8, 0xff, 0xe0, 0, 16], 'JFIF', 200);
const webp = bytes('RIFF', [90, 0, 0, 0], 'WEBPVP8 ', 200);
const png = bytes([0x89], 'PNG\r\n', [0x1a, 0x0a, 0, 0, 0, 13], 'IHDR', 200);
const part = (name: string) => bytes('PK\x03\x04', 22, [name.length, 0, 0, 0], name, 40);
const packets = (first: number, size: number) => {
  const data = Buffer.alloc(size * 5);
  for (let at = first; at < data.length; at += size) data[at] = 0x47;
  return data;
};
const asf = (more: string) => bytes([...Buffer.from('3026b2758e66cf11a6d900aa0062ce6c', 'hex')], 40, [...Buffer.from(more, 'hex')], 40);

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

describe('the kind of a file', () => {
  test.each([
    ['a voice note of a chat', bytes('OggS', 24, 'OpusHead', 100), 'PTT-20261102-WA0003.opus', '', 'audio/ogg', '.ogg'],
    ['an OGG video', bytes('OggS', 24, '\x80theora', 100), 'a.ogv', 'video/ogg', 'video/ogg', '.ogv'],
    ['a call recorded by a phone', box('M4A '), 'Call 9876.m4a', 'audio/x-m4a', 'audio/mp4', '.m4a'],
    ['an older call recording', bytes('#!AMR\n', 100), 'rec.amr', 'audio/amr', 'audio/amr', '.amr'],
    ['a 3GP recording', box('3gp5'), 'rec.3ga', 'audio/3gpp', 'video/3gpp', '.3gp'],
    ['an iPhone video', box('qt  '), 'IMG_0004.MOV', 'video/quicktime', 'video/quicktime', '.mov'],
    ['an iPhone video that was renamed', box('qt  '), 'clip.mp4', 'video/mp4', 'video/quicktime', '.mov'],
    ['a video of an old camera without a kind at its start', bytes([0, 0, 8, 0], 'moov', 200), 'MVI_1.MOV', '', 'video/quicktime', '.mov'],
    ['an MP3 with a title', bytes('ID3', [4, 0, 0, 0, 0, 0, 0], 200), 'a.mp3', 'audio/mpeg', 'audio/mpeg', '.mp3'],
    ['an MP3 without one', bytes([0xff, 0xfb, 0x90, 0x64], 200), 'a.mp3', '', 'audio/mpeg', '.mp3'],
    ['AAC', bytes([0xff, 0xf1, 0x50, 0x80], 200), 'a.aac', '', 'audio/aac', '.aac'],
    ['FLAC', bytes('fLaC', 100), 'a.flac', '', 'audio/flac', '.flac'],
    ['WebM', bytes([0x1a, 0x45, 0xdf, 0xa3], 20, 'webm', 100), 'a.webm', 'video/webm', 'video/webm', '.webm'],
    ['MKV', bytes([0x1a, 0x45, 0xdf, 0xa3], 20, 'matroska', 100), 'a.mkv', '', 'video/x-matroska', '.mkv'],
    ['AVI', bytes('RIFF', [1, 1, 1, 1], 'AVI LIST', 100), 'a.avi', 'video/avi', 'video/x-msvideo', '.avi'],
    ['a WAV of more than 4 GB', bytes('RF64', [255, 255, 255, 255], 'WAVEds64', 100), 'a.wav', 'audio/wav', 'audio/wav', '.wav'],
    ['WMV', asf('c0ef19bc4d5bcf11a8fd00805f5c442b'), 'a.wmv', 'video/x-ms-wmv', 'video/x-ms-wmv', '.wmv'],
    ['WMA', asf('00'), 'a.wma', 'audio/x-ms-wma', 'audio/x-ms-wma', '.wma'],
    ['a camera stream', packets(0, 188), 'a.ts', 'video/vnd.dlna.mpeg-tts', 'video/mp2t', '.ts'],
    ['a camcorder stream', packets(4, 192), 'a.MTS', '', 'video/mp2t', '.ts'],
    ['MPEG', bytes([0, 0, 1, 0xba], 100), 'a.mpg', 'video/mpeg', 'video/mpeg', '.mpg'],
    ['a recorder that puts its own mark first', bytes('IMKH', 36, [0, 0, 1, 0xba], 100), 'ch01.mp4', 'video/mp4', 'video/mpeg', '.mpg'],
    ['another recorder', bytes('DHAV', 100), 'NVR_ch1.dav', '', 'video/x-dav', '.dav'],
    ['FLV', bytes('FLV\x01', 100), 'a.flv', '', 'video/x-flv', '.flv'],
    ['AIFF', bytes('FORM', [0, 0, 0, 90], 'AIFFCOMM', 100), 'a.aif', '', 'audio/aiff', '.aiff'],
    ['CAF', bytes('caff', [0, 1, 0, 0], 'desc', 100), 'a.caf', '', 'audio/x-caf', '.caf'],
    ['a web picture under a wrong name', webp, 'photo.jpg', 'image/jpeg', 'image/webp', '.webp'],
    ['a PNG under a wrong name', png, 'photo.jpg', 'image/jpeg', 'image/png', '.png'],
    ['a photo that breaks off before its first zero byte', bytes([0xff, 0xd8, 0xff, 0xe0], 'broken'), 'photo.jpg', 'image/jpeg', 'image/jpeg', '.jpg'],
    ['a picture as Windows saves it', jpeg, 'photo.jfif', 'image/jpeg', 'image/jpeg', '.jpg'],
    ['an iPhone photo without a type', box('heic'), 'IMG_1.HEIC', 'application/octet-stream', 'image/heic', '.heic'],
    ['an iPhone photo of the other kind', box('mif1'), 'IMG_1.heif', '', 'image/heic', '.heic'],
    ['a GIF', bytes('GIF89a', 100), 'a.gif', 'image/gif', 'image/gif', '.gif'],
    ['a scan', bytes('II*\0', 100), 'scan.tif', 'image/tiff', 'image/tiff', '.tiff'],
    ['a PDF without an ending', bytes('%PDF-1.7\n1 0 obj', 50), 'statement', '', 'application/pdf', '.pdf'],
    ['a PDF called a video', bytes('%PDF-1.7\n1 0 obj', 50), 'clip.mp4', 'video/mp4', 'application/pdf', '.pdf'],
    ['a PDF after some lines of a mail program', bytes('\r\n\r\n%PDF-1.4\n', [0xe2, 0xe3], 50), 'a.pdf', 'application/pdf', 'application/pdf', '.pdf'],
    ['a Word document', bytes(...[part('[Content_Types].xml'), part('word/document.xml')].map((b) => [...b])), 'a.docx', DOCX, DOCX, '.docx'],
    ['a Word document whose first bytes name no part of it', bytes([...part('[Content_Types].xml')], 300), 'a.docx', '', DOCX, '.docx'],
    ['an Excel table called .docx', bytes(...[part('_rels/.rels'), part('xl/workbook.xml')].map((b) => [...b])), 'a.docx', DOCX, XLSX, '.xlsx'],
    ['a CSV as Windows browsers send it', bytes('date,amount\n1,2\n'), 'a.csv', 'application/vnd.ms-excel', 'text/csv', '.csv'],
    ['a TSV', bytes('date\tamount\n1\t2\n'), 'a.tsv', '', 'text/csv', '.csv'],
    ['a chat export', bytes('01/11/26, 10:20 - A: hello\n'), 'WhatsApp Chat with A.txt', 'text/plain', 'text/plain', '.txt'],
    ['a log', bytes('10:20 started\n'), 'dvr.log', '', 'text/plain', '.txt'],
    ['text of Windows Notepad', Buffer.from('\uFEFFनमस्ते hello', 'utf16le'), 'note.txt', 'text/plain', 'text/plain', '.txt'],
    ['a table in two bytes for each letter', Buffer.from('\uFEFFa,b\n1,2', 'utf16le'), 'a.csv', 'text/csv', 'text/csv', '.csv'],
    ['the same without its mark', Buffer.from('date,amount\n1,2\n', 'utf16le'), 'a.csv', 'text/csv', 'text/csv', '.csv'],
    ['text in an older Windows alphabet', bytes('Caf', [0xe9], ' 500\n'), 'a.txt', 'text/plain', 'text/plain', '.txt'],
    ['JSON without a type', bytes('[{"a":1}]'), 'a.json', '', 'application/json', '.json'],
    ['a drawing', bytes('<?xml version="1.0"?>\n<svg xmlns="x"></svg>'), 'a.svg', 'image/svg+xml', 'image/svg+xml', '.svg'],
    ['a page with a drawing in it', bytes('<html><body><svg></svg></body></html>'), 'a.svg', 'image/svg+xml', 'text/plain', '.txt'],
    ['a playlist that calls itself a video', bytes('#EXTM3U\nfile:///etc/passwd\n'), 'clip.mp4', 'video/mp4', 'text/plain', '.txt'],
    ['a sentence with "free" where a video has its mark', bytes('The free evening market'), 'a.txt', 'text/plain', 'text/plain', '.txt'],
    ['a note about a car', bytes('BMW seen at the gate'), 'a.txt', 'text/plain', 'text/plain', '.txt'],
    ['a list of recorders', bytes('DAHUA NVR, 8 cameras'), 'a.txt', 'text/plain', 'text/plain', '.txt'],
  ])('%s', async (_what, head, name, declared, mimeType, ending) => {
    expect(await kindOfFile(head, name, declared)).toEqual({ mimeType, ending });
  });

  test.each([
    ['nothing', Buffer.alloc(0), 'a.csv', 'a.csv is empty. Nothing was added.'],
    ['a packed folder', bytes([...part('photo.jpg')], 300), 'all.zip', 'Unpack it'],
    ['older slides', bytes([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1], 600), 'a.ppt', 'Save it as PDF, DOCX or XLSX'],
    ['a program', bytes('MZ', [0x90, 0], 300), 'invoice.pdf', 'is a program'],
    ['bytes of no known kind', bytes([1, 2, 3, 0, 0, 9, 200], 300), 'dump.bin', 'of no kind that can be read here'],
  ])('refuses %s in words that help', async (_what, head, name, words) => {
    await expect(kindOfFile(head, name, 'application/octet-stream')).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining(words) });
  });

  test('a name that promises another kind is mentioned, any other name is not', () => {
    expect(nameNote('photo.jpg', 'image/webp')).toBe('The name ends in .jpg, but the content is a WebP picture. It is read as what it is.');
    expect(nameNote('fake.pdf', 'text/plain')).toContain('the content is plain text');
    for (const [name, kind] of [['photo.JPEG', 'image/jpeg'], ['statement.final', 'application/pdf'], ['statement', 'application/pdf'], ['a.m4a', 'video/mp4'], ['x.bin', 'odd/kind']] as const) {
      expect(nameNote(name, kind)).toBeNull();
    }
  });
});
