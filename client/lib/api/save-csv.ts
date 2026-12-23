import { apiClient } from './client';
import { AppError } from './error';
import { INLINE_ERRORS } from './inline-errors';

/** Saves text or bytes under a name. */
export function saveFile(name: string, content: Blob | string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(typeof content === 'string' ? new Blob([content], { type: 'text/csv' }) : content);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

/** Fetches a list as a file. As bytes: read as text it would lose the mark that tells a spreadsheet how to read rupee signs. */
export async function saveCsv(path: string, params: Record<string, string>, query: Record<string, string>, name: string) {
  const { data, error, response } = (await apiClient.GET(path, { params: { path: params, query }, headers: INLINE_ERRORS, parseAs: 'blob' })) as {
    data?: Blob; error?: { message?: string }; response?: { status: number };
  };
  if (error || !data) throw new AppError(error?.message ?? 'The list could not be downloaded.', response?.status ?? 0);
  saveFile(name, data);
}
