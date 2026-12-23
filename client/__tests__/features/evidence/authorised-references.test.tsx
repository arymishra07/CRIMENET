import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthorisedReferences } from '@/features/evidence/components/references/authorised-references';
import type { EvidenceItem } from '@/features/evidence/components/vault/vault-grid';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const ok = (data: unknown) => ({ data: { data }, response: { status: 200 } });
const LIST = '/api/cases/{caseId}/authorised-references';
const files = [{ id: 'ref', title: 'answer.pdf' }, { id: 'form', title: 'form.pdf' }] as EvidenceItem[];
const reference = {
  evidenceFileId: 'ref', fileName: 'answer.pdf', sha256: 'ab'.repeat(32), agency: 'Invented Passport Office', authorisedBy: 'Test Officer', authorityReference: 'Letter TEST/7',
  receivedHow: 'By post', receivedOn: '2026-12-01', hashStatedByAgency: false, recordedBy: 'Officer One', recordedAt: '2026-12-02T04:00:00Z',
  covers: [{ field: 'Passport no', value: 'T0000001', page: 1, foundInFile: true }, { field: 'Name', value: 'INVENTED HOLDER', page: null, foundInFile: false }],
};
const check = (field: string, outcome: string, state: string, extra: object = {}) => ({
  id: field, outcome, nextStep: `step ${field}`, scope: { field }, sourcesReplaced: false, run: { finishedAt: '2026-12-03T04:00:00Z' }, sources: [{ role: 'SUBJECT', observation: { evidenceFileId: 'form' } }],
  detail: { state, says: `says ${field}`, value: 'x', referenceValue: null, reasons: [], limits: ['An officer brought this reference in.'], reference: { evidenceFileId: 'ref', test: false, signer: null }, ...extra },
});
let checks: unknown[];
let permissions: unknown[];

beforeEach(() => {
  checks = [];
  permissions = [{ resource: 'case', action: 'update' }, { resource: 'case', action: 'startCheck' }];
  POST.mockReset().mockResolvedValue(ok([]));
  GET.mockReset().mockImplementation(async (path: string) => {
    if (path === '/api/me/permissions') return ok(permissions);
    if (path === LIST) return ok([reference]);
    if (path === '/api/cases/{caseId}/findings') return ok({ total: checks.length, findings: checks });
    throw new Error(path);
  });
});
afterEach(cleanup);

async function section() {
  render(<QueryClientProvider client={new QueryClient()}><AuthorisedReferences caseId="case-1" files={files} /></QueryClientProvider>);
  return within(await screen.findByRole('listitem', { name: 'answer.pdf' }));
}
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('authorised references of a case', () => {
  it('say who authorised each, where it came from, what it covers, and that no agency was asked', async () => {
    const item = await section();
    expect(item.getByText(/From Invented Passport Office/)).toHaveTextContent('Authorised by Test Officer, Letter TEST/7');
    expect(item.getByRole('list', { name: 'Covers' })).toHaveTextContent('Name: INVENTED HOLDER (typed by an officer, not found in the text of the file)');
    expect(screen.getByText(/has no connection to one/)).toBeInTheDocument();
  });

  it('keep a match, a field that is not covered and one that is not verified apart, and name a test', async () => {
    const test = { reference: { evidenceFileId: 'ref', test: true, signer: { name: 'TEST SIGNER', issuer: 'TEST ROOT' } } };
    checks = [
      check('Passport no', 'SUPPORTED', 'MATCHES'), check('Date', 'SUPPORTED', 'MATCHES', test), check('Address', 'UNVERIFIED', 'NOT_COVERED'),
      check('Name', 'INCONCLUSIVE', 'MATCHES', { reasons: [{ code: 'ISSUER_UNKNOWN', text: 'The issuer is not known.' }] }),
    ];
    const item = await section();
    for (const name of ['Passport no: Matches', 'Date: Matches (test)', 'Address: Not covered', 'Name: Not verified']) expect(await item.findByRole('listitem', { name })).toBeInTheDocument();
    expect(item.getByRole('listitem', { name: 'Name: Not verified' })).toHaveTextContent('The issuer is not known.');
    expect(item.getByRole('listitem', { name: 'Address: Not covered' })).toHaveTextContent('Next step: step Address');
    expect(item.getByRole('listitem', { name: 'Date: Matches (test)' })).toHaveTextContent('Signed by TEST SIGNER, issued by TEST ROOT');
  });

  it('are compared with the fields that have a value', async () => {
    const item = await section();
    fireEvent.click(await item.findByRole('button', { name: 'Compare a file with this' }));
    const send = item.getByRole('button', { name: 'Compare these fields' });
    expect(send).toBeDisabled();
    type('File to compare', 'form');
    type('Value 1', 'T0000001');
    fireEvent.click(send);
    await waitFor(() => expect(POST).toHaveBeenCalledWith('/api/cases/{caseId}/reference-checks', expect.objectContaining({
      body: { referenceFileId: 'ref', subjectFileId: 'form', fields: [{ field: 'Passport no', value: 'T0000001' }] },
    })));
  });

  it('are recorded with everything that is asked for', async () => {
    await section();
    fireEvent.click(await screen.findByRole('button', { name: 'Record an authorised reference' }));
    const send = screen.getByRole('button', { name: 'Record it' });
    type('File with the answer', 'form');
    type('Agency that answered', 'Invented Office');
    type(/Officer who authorised it/, 'Test Officer');
    type(/Number or date/, 'Letter 8');
    type(/How the answer reached/, 'By hand');
    type('Received on', '2026-12-05');
    type('Field 1', 'Serial no');
    expect(send).toBeDisabled();
    type('Value 1', '77');
    type(/Page 1/, '2');
    POST.mockResolvedValue(ok(reference));
    fireEvent.click(send);
    await waitFor(() => expect(POST).toHaveBeenCalledWith(LIST, expect.objectContaining({
      body: { evidenceFileId: 'form', agency: 'Invented Office', authorisedBy: 'Test Officer', authorityReference: 'Letter 8', receivedHow: 'By hand', receivedOn: '2026-12-05', covers: [{ field: 'Serial no', value: '77', page: 2 }] },
    })));
  });

  it('are read only for an officer who may not change the case', async () => {
    permissions = [];
    await section();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
