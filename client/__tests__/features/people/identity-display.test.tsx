import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { ReactFlowProvider } from '@xyflow/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PeopleIndex } from '@/features/people/components/people-index';
import { People360Profile } from '@/features/people/components/people-360-profile';
import { PeopleTab } from '@/features/cases/components/tabs/people-tab';
import { EntityNode } from '@/features/link-chart/components/entity-node';
import { useChart } from '@/features/link-chart/api/use-chart';

const GET = vi.hoisted(() => vi.fn());
const overview = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiClient: { GET } }));
vi.mock('@/features/cases/api/case-overview', () => ({ useCaseOverview: overview }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const NOT_CONFIRMED = 'Inferred from a FIR, not confirmed';

const person = {
  id: 'person-abc123', fullName: null, aliases: [], gender: null, status: 'UNIDENTIFIED',
  isMinor: false, isProtected: false, isRedacted: false, caseCount: 1,
};
const profile = {
  ...person, fullName: 'Ravi Kumar', status: 'IDENTIFIED', identitySource: 'FIR_INFERRED', dateOfBirth: null,
  cases: [], assets: { phones: [], bankAccounts: [], vehicles: [] }, relationships: [], faces: [], merges: [],
};

const wrap = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
);

beforeEach(() => {
  GET.mockReset();
  overview.mockReset();
});
afterEach(cleanup);

describe('a person with no name', () => {
  it('is told apart by a short id in the people list', async () => {
    GET.mockResolvedValue(ok({ total: 1, page: 1, pageSize: 20, people: [person] }));
    render(<PeopleIndex />, { wrapper: wrap });
    expect(await screen.findByText('Unidentified person #abc123')).toBeInTheDocument();
  });

  it('is told apart on a case, while a protected identity stays withheld', () => {
    overview.mockReturnValue({
      data: {
        people: {
          total: 2,
          items: [
            { key: 'k1', personId: 'person-abc123', name: null, aliases: [], roles: ['SUSPECT'], protected: false },
            { key: 'k2', personId: null, name: null, aliases: [], roles: ['VICTIM'], protected: true },
          ],
        },
      },
      isPending: false,
    });
    render(<PeopleTab caseId="c1" />, { wrapper: wrap });
    expect(screen.getByText('Unidentified person #abc123')).toBeInTheDocument();
    expect(screen.getByText('Protected identity (withheld)')).toBeInTheDocument();
  });

  it('gets its own label on the link chart', async () => {
    const node = { kind: 'person', detail: 'Suspect', protected: false, label: 'Unnamed person' };
    GET.mockResolvedValue(ok({ nodes: [{ ...node, id: 'x-000111' }, { ...node, id: 'x-000222' }], links: [], evidence: [] }));
    const { result } = renderHook(() => useChart('c1'), { wrapper: wrap });
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data?.nodes.map((n) => n.label)).toEqual([
      'Unidentified person #000111',
      'Unidentified person #000222',
    ]);
  });
});

describe('a name inferred from a FIR', () => {
  it('is marked as unconfirmed on the profile', async () => {
    GET.mockResolvedValue(ok(profile));
    render(<People360Profile personId="person-abc123" />, { wrapper: wrap });
    expect(await screen.findByRole('heading', { name: 'Ravi Kumar' })).toBeInTheDocument();
    // Beside the name and in the identity source row.
    expect(screen.getAllByText(NOT_CONFIRMED)).toHaveLength(2);
  });

  it('is not marked once an officer has confirmed it', async () => {
    GET.mockResolvedValue(ok({ ...profile, identitySource: 'CONFIRMED' }));
    render(<People360Profile personId="person-abc123" />, { wrapper: wrap });
    expect(await screen.findByText('Confirmed by an officer')).toBeInTheDocument();
    expect(screen.queryByText(NOT_CONFIRMED)).not.toBeInTheDocument();
  });

  it('is drawn as inferred on the link chart when the server says so', () => {
    const data = {
      node: { id: 'p', kind: 'person' as const, label: 'Ravi Kumar', detail: 'Suspect', protected: false, identitySource: 'FIR_INFERRED' },
      dim: false,
      picked: false,
      ring: '#8B9BFF',
      scale: 1,
      rank: null,
      degree: 0,
      owner: null,
    };
    render(
      <ReactFlowProvider>
        <EntityNode {...({ data } as unknown as React.ComponentProps<typeof EntityNode>)} />
      </ReactFlowProvider>,
    );
    expect(screen.getByText('Inferred name')).toBeInTheDocument();
    // The bubble's ring is drawn dashed for a name nobody has confirmed.
    expect(screen.getByTitle(/inferred from a FIR, not confirmed/).firstElementChild).toHaveStyle({ borderStyle: 'dashed' });
  });
});
