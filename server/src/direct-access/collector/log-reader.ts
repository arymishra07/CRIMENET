/**
 * Reads what was added to a log since the last time, also over files that were renamed or started anew. A log that is
 * shorter than before, was rewritten or is gone is reported: then records may be missing.
 */
import { createHash } from 'crypto';
import { open, readdir, stat } from 'fs/promises';
import path from 'path';

/** A file is known by its first line, which holds a time, so that a renamed file is still the same one. */
export interface Position { file: string; offset: number; before: string }

export interface Added {
  text: string;
  /** Position of `text` in its file. */
  file: string;
  from: number;
  /** This file will not grow any more: a later one exists. */
  ended: boolean;
  broken: 'SHORTER' | 'REWRITTEN' | 'GONE' | null;
  more: boolean;
}

const MOST = 4 * 1024 * 1024;
const TAIL = 2048;

const print = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex').slice(0, 32);

async function bytesOf(name: string, from: number, length: number): Promise<Buffer> {
  const file = await open(name, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await file.read(buffer, 0, length, from);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

/** Null for a file that has no whole line yet. */
async function identify(name: string): Promise<string | null> {
  const start = await bytesOf(name, 0, 4096);
  const end = start.indexOf(10);
  return start.length === 0 || (end === -1 && start.length < 4096) ? null : print(end === -1 ? start : start.subarray(0, end));
}

export class LogReader {
  private failedAt: string | null = null;

  /** `order` puts the files of one log in the order in which they were written. */
  constructor(private readonly folder: string, private readonly belongs: (name: string) => boolean, private readonly order: 'NAME' | 'TIME', public position: Position | null) {}

  private async files(): Promise<Array<{ name: string; id: string; size: number }>> {
    const names = (await readdir(this.folder)).filter(this.belongs);
    const found = await Promise.all(names.map(async (name) => {
      const full = path.join(this.folder, name);
      const info = await stat(full);
      return { name: full, id: await identify(full), size: info.size, time: info.mtimeMs };
    }));
    return found.filter((file) => file.id !== null).sort((a, b) => this.order === 'NAME' ? (a.name < b.name ? -1 : 1) : a.time - b.time)
      .map((file) => ({ name: file.name, id: file.id!, size: file.size }));
  }

  /** Reads on from the last position. Null: nothing new. Throws when the folder cannot be read. */
  async read(): Promise<Added | null> {
    const files = await this.files();
    let broken: Added['broken'] = null;
    let index = this.position ? files.findIndex((file) => file.id === this.position!.file) : 0;
    let from = this.position?.offset ?? 0;
    if (index === -1) {
      if (files.length === 0 && this.failedAt === this.position!.file) return null;
      this.failedAt = this.position!.file;
      if (files.length === 0) return { text: '', file: this.position!.file, from, ended: false, broken: 'GONE', more: false };
      // Every file that is there is read from its start. What was read before is recognised and not added twice.
      [index, from, broken] = [0, 0, 'GONE'];
    }
    this.failedAt = null;
    const file = files[index];
    if (!file) return null;
    if (this.position && !broken) {
      if (file.size < from) broken = 'SHORTER';
      else if (print(await bytesOf(file.name, Math.max(0, from - TAIL), Math.min(TAIL, from))) !== this.position.before) broken = 'REWRITTEN';
      if (broken) from = 0;
    }
    const ended = index < files.length - 1;
    const bytes = await bytesOf(file.name, from, Math.min(MOST, Math.max(0, file.size - from)));
    if (bytes.length === 0 && !broken) {
      if (!ended) return null;
      this.position = { file: files[index + 1]!.id, offset: 0, before: print(new Uint8Array()) };
      return this.read();
    }
    return { text: bytes.toString('latin1'), file: file.id, from, ended, broken, more: from + bytes.length < file.size || ended };
  }

  /** Says how much of the last answer was used. */
  async used(added: Added, length: number): Promise<void> {
    if (added.text === '') return;
    const offset = added.from + length;
    const file = (await this.files()).find((item) => item.id === added.file);
    if (file) this.position = { file: added.file, offset, before: print(await bytesOf(file.name, Math.max(0, offset - TAIL), Math.min(TAIL, offset))) };
  }
}
