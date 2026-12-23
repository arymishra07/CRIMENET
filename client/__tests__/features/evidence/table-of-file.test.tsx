/** The file sheet of tables and locked PDFs: what was taken in, what was refused and why, what was not read, and the password. */
import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileSheet } from '@/features/evidence/components/detail/file-sheet';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const evidence = {
  id: 'ev1', caseId: 'case-1', originalFileName: 'april.xlsx', detectedMimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', processingStatus: 'COMPLETED',
  sourceType: 'BANK_STATEMENT', sha256Hash: 'abc', sizeBytes: '900', uploadedAt: '2026-12-16T04:00:00Z', importSummary: null as unknown, foundTable: null as string | null,
};
let detail: Record<string, unknown>;
let permissions: unknown[];

beforeEach(() => {
  GET.mockReset();
  POST.mockReset();
  permissions = [{ resource: 'evidence', action: 'upload' }];
  detail = {};
  GET.mockImplementation(async (path: string) => {
    if (path === '/api/me/permissions') return ok(permissions);
    if (path === '/api/evidence/{id}/timeline') return ok({ timeline: [{ id: 's1', stage: 'FILE_PICTURES', status: 'COMPLETED', error: null, progress: null }] });
    return path === '/api/evidence/{id}' ? ok({ entities: [], ...detail, evidence: { ...evidence, ...(detail.evidence as object) } }) : { error: { message: 'not here' }, response: { status: 404 } };
  });
});
afterEach(cleanup);

const show = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <FileSheet file={{ id: 'ev1', title: 'april.xlsx', uploadedAt: evidence.uploadedAt }} onClose={() => {}} />
  </QueryClientProvider>,
);
const rows = async () => within(await screen.findByRole('region', { name: 'Rows of this table' }));

describe('the rows of a table in the file sheet', () => {
  const part = { headingRow: 1, rowsAbove: 0, skipped: 0 };
  const summary = {
    inserted: 40, skipped: 0, otherSheets: ['June'],
    errorRows: [{ sheet: 'April', rowNumber: 9, errors: ['The amount was not understood: 12,50'] }, { sheet: 'May', rowNumber: 3, errors: ['There is no amount in this row'] }],
    parts: [{ ...part, sheet: 'April', inserted: 212, refusedRows: 1, reasons: [{ reason: 'The amount was not understood', rows: 1 }] }, { ...part, sheet: 'May', inserted: 40, refusedRows: 1, reasons: [{ reason: 'There is no amount in this row', rows: 1 }] }],
  };

  it('are told sheet by sheet, with every refused row and its reason, and the sheet nobody has taken', async () => {
    detail = { evidence: { importSummary: summary } };
    show();
    const section = await rows();
    expect(section.getByText(/^Imported 212 rows from sheet April\./)).toBeInTheDocument();
    expect(section.getByText(/^Imported 40 rows from sheet May\./)).toBeInTheDocument();
    expect(section.getAllByText('Row 9: The amount was not understood: 12,50')).toHaveLength(1);
    expect(section.getByText('Row 3: There is no amount in this row')).toBeInTheDocument();
    expect(section.getByText('Not imported: sheet June.')).toBeInTheDocument();
    fireEvent.click(await section.findByRole('button', { name: 'Import another sheet' }));
    expect(section.getByRole('button', { name: 'Check the table' })).toBeInTheDocument();
  });

  it('of an import made before are shown too, and nobody without the right is offered another', async () => {
    permissions = [];
    detail = { evidence: { importSummary: { inserted: 5, skipped: 2, errorRows: [{ rowNumber: 4, errors: ['No date'] }] } } };
    show();
    const section = await rows();
    expect(section.getByText('Imported 5 rows. 2 rows were already on record. 1 row was left out, here is why:')).toBeInTheDocument();
    expect(section.getByText('Row 4: No date')).toBeInTheDocument();
    expect(section.queryByRole('button')).toBeNull();
  });

  it('taken in without an officer say so, and rows an officer took in do not', async () => {
    const words = 'The program took these rows in by itself, because nothing about this table was unclear.';
    detail = { evidence: { importSummary: { ...summary, byItself: true } } };
    show();
    expect((await rows()).getByText(words)).toBeInTheDocument();
    cleanup();
    detail = { evidence: { importSummary: summary } };
    show();
    expect((await rows()).queryByText(words)).toBeNull();
  });

  it('can be imported from here while none are taken; a file without a table has no such part', async () => {
    detail = { evidence: { foundTable: 'BANK_STATEMENT', detectedMimeType: 'application/pdf' } };
    show();
    expect(await (await rows()).findByRole('button', { name: 'Import records' })).toBeInTheDocument();
    cleanup();
    detail = { evidence: { detectedMimeType: 'application/pdf' } };
    show();
    expect(await screen.findByRole('region', { name: 'Picked out of the file' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Rows of this table' })).toBeNull();
  });
});

describe('what was not read of a file', () => {
  it('is said at the top of its sheet', async () => {
    detail = { readingNotes: ['The file has 620 pages. Only the first 500 were read.'] };
    show();
    expect(await screen.findByText('The file has 620 pages. Only the first 500 were read.')).toBeInTheDocument();
    expect(await screen.findByText('Pictures in the file read: Done')).toBeInTheDocument();
    expect(screen.queryByLabelText('Password of the file')).toBeNull();
  });
});

describe('a PDF with a password', () => {
  beforeEach(() => { detail = { needsPassword: true, readingNotes: [], evidence: { detectedMimeType: 'application/pdf', processingStatus: 'FAILED' } }; });

  it('takes the password once and forgets it', async () => {
    POST.mockResolvedValueOnce({ error: { message: 'This password does not open the file' }, response: { status: 422 } }).mockResolvedValueOnce(ok({ evidenceId: 'ev1' }));
    show();
    const field = await screen.findByLabelText('Password of the file');
    expect(field).toHaveAttribute('type', 'password');
    expect(field).toHaveAttribute('autocomplete', 'off');
    fireEvent.change(field, { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open and read' }));
    expect(await screen.findByText('This password does not open the file')).toBeInTheDocument();
    expect(field).toHaveValue('');
    fireEvent.change(field, { target: { value: 'Neem 1984' } });
    fireEvent.click(screen.getByRole('button', { name: 'Open and read' }));
    expect(await screen.findByText(/The password was right/)).toBeInTheDocument();
    expect(POST).toHaveBeenLastCalledWith('/api/evidence/{id}/unlock', expect.objectContaining({ params: { path: { id: 'ev1' } }, body: { password: 'Neem 1984' } }));
    await waitFor(() => expect(document.body.innerHTML).not.toContain('Neem 1984'));
  });

  it('asks nobody for it who may not add evidence', async () => {
    permissions = [];
    show();
    expect(await screen.findByText(/This PDF is locked with a password/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Password of the file')).toBeNull();
  });
});
