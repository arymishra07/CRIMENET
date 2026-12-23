import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ReviewTab } from '@/features/cases/components/tabs/review-tab';

vi.mock('@/features/link-chart/api/use-chart', () => ({
  useChart: () => ({
    isPending: false,
    data: {
      nodes: [],
      links: [{ kind: 'named-in', source: 'p-new', target: 'f1' }],
      evidence: [
        { id: 'f1', fileName: 'fir-12.pdf', uploadedAt: '2026-01-02T00:00:00Z' },
        { id: 'f2', fileName: 'calls.csv', uploadedAt: '2026-01-03T00:00:00Z' },
      ],
    },
  }),
}));

const fetchMock = vi.fn();
const reply = (status: number, body: unknown) =>
  ({ ok: status < 400, status, json: async () => body }) as Response;

const claim = (sourceEvidenceId: string) => ({
  sourceEvidenceId, phone: { number: '+919900000001' }, vehicle: null, bankAccount: null,
});
const side = (id: string, fullName: string, more = {}) => ({
  id, fullName, aliases: [], dateOfBirth: null, gender: null, caseLinks: [{ caseId: 'case-1' }],
  faceEmbeddings: [], ownershipClaims: [], ...more,
});
const detail = {
  id: 'm1', matchMethod: 'PHONETIC', confidenceScore: 0.9,
  explanation: { fuzzyScore: 0.7, caseOverlap: true, finalScore: 0.9 },
  sourcePerson: side('p-new', 'Ravi Kumar', { identitySource: 'FIR_INFERRED', dateOfBirth: '1990-01-01T00:00:00Z', ownershipClaims: [claim('f2')] }),
  candidatePerson: side('p-old', 'Ravee Kumar', { dateOfBirth: '1985-05-05T00:00:00Z', ownershipClaims: [claim('elsewhere')] }),
};
const list = {
  total: 1,
  candidates: [{ id: 'm1', caseId: 'case-1', confidenceScore: 0.9, sourcePerson: { id: 'p-new', fullName: 'Ravi Kumar' }, candidatePerson: { id: 'p-old', fullName: 'Ravee Kumar' } }],
};

function show(body: unknown = detail) {
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return reply(200, { data: null });
    return url.includes('status=PENDING') ? reply(200, { data: list }) : reply(200, { data: body });
  });
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewTab caseId="case-1" />
    </QueryClientProvider>,
  );
}

const posts = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST');
const compareNow = async () => fireEvent.click(await screen.findByRole('button', { name: 'Compare Ravi Kumar with Ravee Kumar' }));

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('deciding an identity match', () => {
  it('cannot be done from the list alone', async () => {
    show();
    await screen.findByText('Merge Ravi Kumar into Ravee Kumar?');
    expect(screen.queryByRole('button', { name: /Merge these two records|Not the same person/ })).not.toBeInTheDocument();
    expect(posts()).toHaveLength(0);
  });

  it('shows both records, the signals and the source files', async () => {
    show();
    await compareNow();
    const away = await screen.findByRole('region', { name: 'Record to be merged away' });
    const kept = screen.getByRole('region', { name: 'Record to be kept' });
    expect(within(away).getByRole('button', { name: 'fir-12.pdf' })).toBeInTheDocument();
    expect(within(away).getByRole('button', { name: 'calls.csv' })).toBeInTheDocument();
    expect(within(away).getByText('Inferred from a FIR, not confirmed')).toBeInTheDocument();
    expect(within(kept).getByText('1 file is not part of this case and not listed.')).toBeInTheDocument();
    expect(screen.getByText('Names that sound alike')).toBeInTheDocument();
    expect(screen.getByText('Name similarity 70.0%')).toBeInTheDocument();
    expect(document.body).toHaveTextContent('Same on both: Phone: +919900000001; Linked to the same case');
    expect(document.body).toHaveTextContent('Different: Date of birth');
  });

  it('says what raised and what lowered the score', async () => {
    show({
      ...detail,
      explanation: { fuzzyScore: 1, sharedPhones: 1, sharedAccounts: 0, sharedVehicles: 2, sameDateOfBirth: false, caseOverlap: false, nearby: true, faceSimilarity: null },
    });
    await compareNow();
    expect(await screen.findByText('1 phone number in common')).toBeInTheDocument();
    expect(screen.getByText('2 vehicles in common')).toBeInTheDocument();
    expect(screen.getByText('Different dates of birth, which lowered the score')).toBeInTheDocument();
    expect(screen.getByText('Their cases are from one station or close together')).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('bank account in common');
  });

  it('asks the server for the matches of this case only', async () => {
    show();
    await screen.findByText('Merge Ravi Kumar into Ravee Kumar?');
    expect(fetchMock.mock.calls[0][0]).toContain('caseId=case-1');
  });

  it('asks for a reason and sends it with the decision', async () => {
    show();
    await compareNow();
    const merge = await screen.findByRole('button', { name: 'Merge these two records' });
    expect(merge).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for the decision'), { target: { value: ' Same phone in both FIRs ' } });
    fireEvent.click(merge);
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0][0]).toBe('/api/entity-resolution/candidates/m1/confirm');
    expect(JSON.parse(posts()[0][1].body)).toEqual({ reason: 'Same phone in both FIRs' });
  });

  it('withholds the identifiers of a protected record', async () => {
    show({ ...detail, explanation: null, candidatePerson: { ...detail.candidatePerson, fullName: '[REDACTED]', isRedacted: true } });
    await compareNow();
    const kept = await screen.findByRole('region', { name: 'Record to be kept' });
    expect(kept).toHaveTextContent('Protected identity (withheld)');
    expect(kept).not.toHaveTextContent('+919900000001');
    expect(screen.getByText(/names and identifiers are not compared here/)).toBeInTheDocument();
  });

  it('offers no decision when a record did not arrive', async () => {
    show({ ...detail, candidatePerson: null });
    await compareNow();
    expect(await screen.findByRole('alert')).toHaveTextContent('The two records could not be loaded');
    expect(screen.queryByRole('button', { name: 'Merge these two records' })).not.toBeInTheDocument();
  });
});

describe('records joined by name before', () => {
  it('lists them for a check, without changing anything', async () => {
    fetchMock.mockImplementation(async (url: string) =>
      reply(200, {
        data: url.endsWith('/name-links')
          ? { links: [{ personId: 'p9', fullName: null, files: 2, roleConflict: true }] }
          : list,
      }),
    );
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ReviewTab caseId="case-1" />
      </QueryClientProvider>,
    );
    const flagged = await screen.findByRole('region', { name: 'Earlier links by name' });
    expect(within(flagged).getByRole('link', { name: 'Name withheld' })).toHaveAttribute('href', '/people/p9');
    expect(flagged).toHaveTextContent('named in 2 files of this case');
    expect(posts()).toHaveLength(0);
  });
});
