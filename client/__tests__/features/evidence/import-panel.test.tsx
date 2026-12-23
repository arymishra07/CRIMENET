import React from 'react';
import { render, screen, fireEvent, cleanup, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EvidenceTab } from '@/features/cases/components/tabs/evidence-tab';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const table = {
  id: 'ev1',
  originalFileName: 'calls.csv',
  detectedMimeType: 'text/csv',
  processingStatus: 'NEEDS_REVIEW',
  sourceType: 'CDR',
  importSummary: null,
  uploadedAt: '2026-12-16T04:00:00Z',
};
const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const columns = [{ key: 'aparty', label: 'A Party', samples: ['9800000001'] }, { key: 'bparty', label: 'B Party', samples: [] }, { key: 'circle', label: 'Circle', samples: ['Delhi'] }];
const found = {
  sheets: [{ name: '', hidden: false, rows: 3 }], sheet: 0, headingRow: 1, rowsAbove: 0, above: [], details: {}, notes: [], complete: true,
  firstRows: [{ row: 1, cells: ['A Party', 'B Party'] }, { row: 2, cells: ['9800000001', '9800000002'] }],
};
const dates = { order: 'DMY', question: null, example: null, swapped: false };
const preview = ok({
  fileType: 'CDR',
  profileMatch: { needsMapping: false, suggestedMapping: { aParty: 'aparty' } },
  table: found,
  columns,
  dates,
  firstNumber: 'CALLER',
  stats: {
    totalRows: 2,
    validRows: 2,
    errorRows: 0,
    errors: [],
    reasons: [],
    warnings: [],
    previewRows: [{ aParty: '+919800000001', bParty: '+919800000002', occurredAtUtc: '2026-04-15T03:45:00Z', callType: 'VOICE_MO', durationSeconds: 60 }],
  },
});

function server(files: unknown[], permissions: unknown[] = [{ resource: 'evidence', action: 'upload' }]) {
  GET.mockImplementation(async (path: string) =>
    path === '/api/me/permissions' ? ok(permissions) : ok({ items: files }),
  );
}

const show = () =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <EvidenceTab caseId="case-1" />
    </QueryClientProvider>,
  );

async function open() {
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Import records from calls.csv' }));
  fireEvent.click(screen.getByRole('button', { name: 'Check the table' }));
  await screen.findByText('2 of 2 rows can be taken.');
}

beforeEach(() => {
  GET.mockReset();
  POST.mockReset();
});
afterEach(cleanup);

describe('Importing a table', () => {
  it('previews the rows, then imports with the columns that were shown', async () => {
    server([table]);
    POST.mockImplementation(async (path: string) =>
      path.endsWith('preview') ? preview : ok({ inserted: 2, skipped: 0, errorRows: [] }),
    );
    await open();
    expect(screen.getByText('+919800000001')).toBeInTheDocument();
    expect(screen.getByText(/9:15/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByText(/Imported 2 rows/)).toBeInTheDocument();
    expect(POST).toHaveBeenLastCalledWith(
      '/api/evidence/{id}/import/commit',
      expect.objectContaining({ body: { sourceType: 'CDR', mapping: { aParty: 'aparty' }, sheet: 0, headingRow: 1 } }),
    );
  });

  it('asks for a new check after the country of the numbers is changed, and imports with it', async () => {
    server([table]);
    POST.mockImplementation(async (path: string) => (path.endsWith('preview') ? preview : ok({ inserted: 2, skipped: 0, errorRows: [] })));
    await open();
    expect(screen.getByLabelText('Time zone')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Numbers without a country code are from'), { target: { value: 'US' } });
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    await screen.findByText(/Imported 2 rows/);
    for (const [, sent] of POST.mock.calls.slice(1)) expect(sent.body).toMatchObject({ country: 'US' });
  });

  it('asks for a new check after a column is changed', async () => {
    server([table]);
    POST.mockResolvedValue(preview);
    await open();
    fireEvent.change(screen.getByLabelText('Called number'), { target: { value: 'bparty' } });
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import' })).toBeEnabled());
    expect(POST).toHaveBeenLastCalledWith(
      '/api/evidence/{id}/import/preview',
      expect.objectContaining({ body: { sourceType: 'CDR', mapping: { aParty: 'aparty', bParty: 'bparty' } } }),
    );
  });

  it('shows the reason when the server refuses the import', async () => {
    server([table]);
    POST.mockImplementation(async (path: string) =>
      path.endsWith('preview') ? preview : { error: { message: 'No rows could be imported.' }, response: { status: 422 } },
    );
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No rows could be imported.');
  });

  it('offers nothing to an officer who may not add evidence', async () => {
    server([table], []);
    show();
    expect(await screen.findByText('calls.csv')).toBeInTheDocument();
    expect(screen.queryByText('Waiting to be imported')).not.toBeInTheDocument();
  });

  const STATEMENT = {
    fileType: 'BANK_STATEMENT',
    profileMatch: { needsMapping: false, suggestedMapping: { date: 'txn date', withdrawal: 'debit' } },
    table: {
      ...found, sheets: [{ name: 'April', hidden: false, rows: 229 }, { name: 'May', hidden: false, rows: 40 }], headingRow: 14, rowsAbove: 13, above: ['INVENTED BANK', 'Account Number : 00012345678901'],
      details: { accountNumber: '00012345678901', ifsc: 'SBIN0009999', holderName: 'Asha Example', from: '01/04/2024', to: '30/04/2024' }, notes: ['Compare a few rows with the page.'],
    },
    columns: [{ key: 'txn date', label: 'Txn Date', samples: ['01/04/2024'] }, { key: 'debit', label: 'Debit', samples: [] }],
    dates,
    stats: {
      totalRows: 215, validRows: 212, errorRows: 3, previewRows: [], warnings: [],
      reasons: [{ reason: 'A line with totals, not a record', rows: 2 }, { reason: 'The date was not understood', rows: 1 }],
      errors: [{ rowNumber: 40, errors: ['The date was not understood: 32/04/2024'] }],
    },
  };
  const bankFile = { ...table, originalFileName: 'april.xls', detectedMimeType: 'application/vnd.ms-excel', sourceType: 'BANK_STATEMENT' };
  async function openStatement(answers: Record<string, unknown>[], file: object = bankFile) {
    server([file]);
    POST.mockImplementation(async (path: string) => (path.endsWith('preview') ? ok(answers.length > 1 ? answers.shift() : answers[0]) : ok({
      inserted: 212, skipped: 0, errorRows: [{ rowNumber: 40, sheet: 'April', errors: ['The date was not understood: 32/04/2024'] }], refusedRows: 3, otherSheets: ['May'],
      parts: [{ sheet: 'April', headingRow: 14, rowsAbove: 13, inserted: 212, skipped: 0, refusedRows: 3, reasons: [{ reason: 'The date was not understood', rows: 3 }] }],
    })));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Import records from april.xls' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check the table' }));
    await screen.findByLabelText('Row with the headings');
  }
  const sent = () => POST.mock.calls.at(-1)![1].body;

  it('says where the table begins, how many rows can be taken and why others cannot', async () => {
    await openStatement([STATEMENT]);
    expect(screen.getByText('Heading found in row 14. 13 rows above it left out.')).toBeInTheDocument();
    expect(screen.getByText('212 of 215 rows can be taken; 3 cannot, here is why:')).toBeInTheDocument();
    expect(screen.getByText('2 rows: A line with totals, not a record')).toBeInTheDocument();
    expect(screen.getByText('Row 40: The date was not understood: 32/04/2024')).toBeInTheDocument();
    expect(screen.getByText('INVENTED BANK')).toBeInTheDocument();
    expect(screen.getByText('Compare a few rows with the page.')).toBeInTheDocument();
    expect(screen.getByText(/Not part of this import: May\./)).toBeInTheDocument();
  });

  it('offers the account written above the table, imports that sheet, and names the one that is left', async () => {
    await openStatement([STATEMENT]);
    expect(screen.getByLabelText('Account number')).toHaveValue('00012345678901');
    expect(screen.getByText(/Filled in from what is written beside the table/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Bank name'), { target: { value: 'State Bank of India' } });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    expect(await screen.findByText(/^Imported 212 rows/)).toHaveTextContent('Imported 212 rows from sheet April. The heading stands in row 14; 13 rows above it were left out. 3 rows below it were left out, here is why:');
    expect(sent()).toEqual({
      sourceType: 'BANK_STATEMENT', mapping: { date: 'txn date', withdrawal: 'debit' }, sheet: 0, headingRow: 14,
      holderAccount: { accountNumber: '00012345678901', ifsc: 'SBIN0009999', bankName: 'State Bank of India', holderName: 'Asha Example' },
    });
    expect(screen.getByText('Not imported: sheet May.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Import another sheet' }));
    await screen.findByLabelText('Row with the headings');
    expect(sent()).toEqual({ sourceType: 'BANK_STATEMENT' });
  });

  it('asks for the heading when none was found, and looks again with the row that was chosen', async () => {
    await openStatement([{ ...STATEMENT, table: { ...STATEMENT.table, headingRow: null, rowsAbove: 0 } }, STATEMENT]);
    expect(screen.getByRole('alert')).toHaveTextContent('No row looks like the headings of a table. Choose the row that holds them.');
    expect(screen.queryByRole('button', { name: 'Import' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Row with the headings'), { target: { value: '2' } });
    expect(await screen.findByRole('button', { name: 'Import' })).toBeInTheDocument();
    expect(sent()).toEqual({ sourceType: 'BANK_STATEMENT', headingRow: 2 });
  });

  it('looks for the heading anew in another sheet', async () => {
    await openStatement([STATEMENT, { ...STATEMENT, table: { ...STATEMENT.table, sheet: 1 } }]);
    fireEvent.change(screen.getByLabelText('Sheet'), { target: { value: '1' } });
    await waitFor(() => expect(screen.getByLabelText('Sheet')).toHaveValue('1'));
    expect(sent()).toEqual({ sourceType: 'BANK_STATEMENT', sheet: 1 });
  });

  it('does not import before the officer has said how the dates are written, when some can only be month first', async () => {
    const asked = { ...STATEMENT, dates: { order: 'MDY', question: 'MONTH_FIRST', example: '04/25/2024', swapped: false } };
    await openStatement([asked]);
    expect(screen.getByText(/can only be read with the month first, such as 04\/25\/2024/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Dates are written'), { target: { value: 'MDY' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Import' })).toBeEnabled());
    expect(sent()).toMatchObject({ dateOrder: 'MDY', mapping: { date: 'txn date' } });
  });

  it('offers the table found in a PDF, and a file that is only text not at all', async () => {
    const pdf = { ...table, sourceType: null, processingStatus: 'COMPLETED', detectedMimeType: 'application/pdf' };
    server([{ ...pdf, originalFileName: 'statement.pdf', foundTable: 'BANK_STATEMENT' }, { ...pdf, id: 'ev2', originalFileName: 'letter.pdf', foundTable: null }]);
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Import records from statement.pdf' }));
    expect(screen.getByLabelText('This file holds')).toHaveValue('BANK_STATEMENT');
    expect(screen.queryByRole('button', { name: 'Import records from letter.pdf' })).toBeNull();
  });
});
