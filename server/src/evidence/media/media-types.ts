/** Which recordings are taken, how they are told apart, and under which name they are stored. The content decides. */
import { isText } from '../plain-text.js';

/** The words follow "the content is". `names`: endings that promise this kind. */
export const RECORDINGS: Record<string, { ending: string; words: string; names: string[] }> = {
  'video/mp4': { ending: '.mp4', words: 'an MP4 recording', names: ['.mp4', '.m4v', '.mp4v', '.m4a', '.m4b', '.3gp', '.mov'] },
  'video/quicktime': { ending: '.mov', words: 'a QuickTime recording (MOV)', names: ['.mov', '.qt'] },
  'video/3gpp': { ending: '.3gp', words: 'a 3GP recording', names: ['.3gp', '.3gpp', '.3g2', '.3ga'] },
  'audio/mp4': { ending: '.m4a', words: 'a sound recording (M4A)', names: ['.m4a', '.m4b', '.mp4'] },
  'audio/wav': { ending: '.wav', words: 'a sound recording (WAV)', names: ['.wav', '.wave'] },
  'audio/mpeg': { ending: '.mp3', words: 'a sound recording (MP3)', names: ['.mp3', '.mp2', '.mpga'] },
  'audio/aac': { ending: '.aac', words: 'a sound recording (AAC)', names: ['.aac'] },
  'audio/amr': { ending: '.amr', words: 'a phone recording (AMR)', names: ['.amr', '.awb'] },
  'audio/ogg': { ending: '.ogg', words: 'a voice note or sound recording (OGG)', names: ['.ogg', '.oga', '.opus'] },
  'video/ogg': { ending: '.ogv', words: 'an OGG video', names: ['.ogv', '.ogg'] },
  'audio/flac': { ending: '.flac', words: 'a sound recording (FLAC)', names: ['.flac'] },
  'video/x-matroska': { ending: '.mkv', words: 'a Matroska recording (MKV)', names: ['.mkv', '.mka'] },
  'video/webm': { ending: '.webm', words: 'a WebM recording', names: ['.webm', '.weba'] },
  'video/x-msvideo': { ending: '.avi', words: 'an AVI video', names: ['.avi'] },
  'video/x-ms-wmv': { ending: '.wmv', words: 'a Windows video (WMV)', names: ['.wmv', '.asf'] },
  'audio/x-ms-wma': { ending: '.wma', words: 'a Windows sound recording (WMA)', names: ['.wma', '.asf'] },
  'video/mp2t': { ending: '.ts', words: 'a camera recording (MPEG-TS)', names: ['.ts', '.mts', '.m2ts'] },
  'video/mpeg': { ending: '.mpg', words: 'an MPEG video', names: ['.mpg', '.mpeg', '.mpv', '.m1v', '.m2v', '.vob', '.dat', '.ps', '.mp4'] },
  'video/h264': { ending: '.h264', words: 'pictures of a camera recorder without a container (H.264)', names: ['.h264', '.264', '.avc', '.dat'] },
  'video/h265': { ending: '.h265', words: 'pictures of a camera recorder without a container (H.265)', names: ['.h265', '.265', '.hevc', '.dat'] },
  'video/x-flv': { ending: '.flv', words: 'a Flash video (FLV)', names: ['.flv'] },
  'audio/aiff': { ending: '.aiff', words: 'a sound recording (AIFF)', names: ['.aiff', '.aif', '.aifc'] },
  'audio/x-caf': { ending: '.caf', words: 'a sound recording (CAF)', names: ['.caf'] },
  'video/x-dav': { ending: '.dav', words: 'a recording of a camera recorder (DAV)', names: ['.dav'] },
};

export const isRecording = (mimeType: string | null | undefined): boolean => Boolean(mimeType && RECORDINGS[mimeType]);

const ASF = Buffer.from('3026b2758e66cf11a6d900aa0062ce6c', 'hex');
const ASF_VIDEO = Buffer.from('c0ef19bc4d5bcf11a8fd00805f5c442b', 'hex');
/** Pictures in the same box as MP4: iPhone photographs, AVIF, raw files of cameras. */
const PICTURE_BRANDS = /^(hei|hev|mif|msf|avi[fs]|crx)/;

function boxed(head: Buffer): string | null {
  const [box, brand] = [head.toString('latin1', 4, 8), head.toString('latin1', 8, 12)];
  if (box === 'ftyp') {
    if (PICTURE_BRANDS.test(brand)) return null;
    if (brand === 'qt  ') return 'video/quicktime';
    if (/^3g/.test(brand)) return 'video/3gpp';
    return /^M4[AB] /.test(brand) ? 'audio/mp4' : 'video/mp4';
  }
  // Older cameras write no kind at the start. The four bytes before are a length, and no text has such bytes.
  return ['moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(box) && head.subarray(0, 4).some((byte) => byte < 9) ? 'video/quicktime' : null;
}

/** The start of a block of MP3 or AAC. Two bytes alone are found by chance, so the numbers after them have to make sense. */
function plainSound(head: Buffer): string | null {
  const [first, second, third] = [head[0]!, head[1]!, head[2]!];
  if (first !== 0xff || (second & 0xe0) !== 0xe0) return null;
  if ((second & 0xf6) === 0xf0) return (third >> 2 & 0x0f) < 13 ? 'audio/aac' : null;
  const [version, layer, rate, frequency] = [second >> 3 & 3, second >> 1 & 3, third >> 4, third >> 2 & 3];
  return version !== 1 && (layer === 1 || layer === 2) && rate !== 0 && rate !== 15 && frequency !== 3 ? 'audio/mpeg' : null;
}

/** Pictures one after another without a container, as some camera recorders export them. The first block tells the kind. */
function barePictures(head: Buffer): string | null {
  const at = head.readUInt32BE(0) === 1 ? 4 : head.readUIntBE(0, 3) === 1 ? 3 : 0;
  if (!at) return null;
  const [first, second] = [head[at]!, head[at + 1]!];
  if (first === 0xb3) return 'video/mpeg';
  if ([0x40, 0x42, 0x46].includes(first) && second === 1) return 'video/h265';
  const nextBlock = head[at + 2] === 0 && head[at + 3] === 0 && head[at + 4]! < 2;
  return [0x27, 0x47, 0x67].includes(first) || (first === 9 && nextBlock) ? 'video/h264' : null;
}

const everyPacket = (head: Buffer, start: number, size: number) =>
  head.length > start + 2 * size && [0, 1, 2].every((n) => head[start + n * size] === 0x47);

/** The kind of recording these first bytes begin, or null. The document service has the same table (`media_kinds.py`). */
export function recordingIn(head: Buffer): string | null {
  if (head.length < 12 || isText(head)) return null;
  const begins = (text: string, at = 0) => head.toString('latin1', at, at + text.length) === text;
  const start = head.subarray(0, 512).toString('latin1');
  if (begins('RIFF') || begins('RF64') || begins('BW64')) return begins('WAVE', 8) ? 'audio/wav' : begins('AVI ', 8) ? 'video/x-msvideo' : null;
  if (begins('ID3') && head[3]! < 0x10 && head[4]! < 0x10) return 'audio/mpeg';
  if (begins('#!AMR')) return 'audio/amr';
  if (begins('OggS')) return /\x80theora|\x01video/.test(start) ? 'video/ogg' : 'audio/ogg';
  if (begins('fLaC')) return 'audio/flac';
  if (begins('\x1a\x45\xdf\xa3')) return /webm/.test(start) ? 'video/webm' : /matroska/.test(start) ? 'video/x-matroska' : null;
  if (head.subarray(0, 16).equals(ASF)) return head.includes(ASF_VIDEO) ? 'video/x-ms-wmv' : 'audio/x-ms-wma';
  // IMKH: the recorders of one maker put forty bytes of their own before an ordinary MPEG stream.
  if (begins('\x00\x00\x01\xba') || begins('IMKH')) return 'video/mpeg';
  if (begins('FLV\x01')) return 'video/x-flv';
  if (begins('FORM') && (begins('AIFF', 8) || begins('AIFC', 8))) return 'audio/aiff';
  if (begins('caff')) return 'audio/x-caf';
  if (begins('DHAV') || begins('DAHUA')) return 'video/x-dav';
  if (everyPacket(head, 0, 188) || everyPacket(head, 4, 192)) return 'video/mp2t';
  return boxed(head) ?? barePictures(head) ?? plainSound(head);
}
