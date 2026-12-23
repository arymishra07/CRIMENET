import multer from 'multer';
import { AppError } from '../types/app-error.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const MAX_FILE_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB

/** MIME types accepted by the evidence upload endpoint. */
const ACCEPTED_MIME_TYPES = new Set([
    'application/pdf',
    'image/jpeg',
    'image/png',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document', // .docx
    'application/msword', // .doc (legacy — parser will give a helpful error)
    'text/csv', // Added for CSV processing
]);

// ---------------------------------------------------------------------------
// Multer instance
// ---------------------------------------------------------------------------

const fileUpload = multer({
  defParamCharset: 'utf8',
    storage: multer.memoryStorage(),
    limits: { fileSize: MAX_FILE_SIZE_BYTES },
    fileFilter: (_req, file, callback) => {
        if (ACCEPTED_MIME_TYPES.has(file.mimetype)) {
            callback(null, true);
            return;
        }

        const supported = [...ACCEPTED_MIME_TYPES].join(', ');
        callback(
            AppError.badRequest(
                400,
                `Unsupported file type "${file.mimetype}". Accepted types: ${supported}`,
            ),
        );
    },
});

// ---------------------------------------------------------------------------
// Exports
// ---------------------------------------------------------------------------

/** Multer middleware: accepts a single file under the field name `"file"`. */
export const uploadSingleFile = fileUpload.single('file');
