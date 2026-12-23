/**
 * Every check that a file can have, in the order an officer reads them. A new check is added here and nowhere else:
 * its reader says whether it applies to a file, and may answer questions of the table in `clashes.ts`.
 */
import { beforeUpload } from './before-upload.js';
import type { CheckReader } from './check-reader.js';
import { copies } from './copies.js';
import { outsideChange } from './outside-change.js';
import { signatures, textAndPicture } from './pdf-file.js';
import { likePictures, recording } from './recording.js';
import { comparisons } from './results.js';
import { fingerprint, firCheck, nameAndContent, reading, virusScan } from './stored-file.js';

export const CHECKS: readonly CheckReader[] = [
  virusScan, nameAndContent, fingerprint, outsideChange, reading, firCheck, signatures, textAndPicture, recording, likePictures, beforeUpload, copies, comparisons,
];
