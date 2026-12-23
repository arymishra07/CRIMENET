import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FacesTab } from '@/features/cases/components/tabs/faces-tab';
import * as api from '@/features/cases/api/case-faces';

vi.mock('@/features/cases/api/case-overview', () => ({
  useCaseOverview: () => ({
    data: { people: { items: [{ key: 'k', personId: 'p2', name: 'Asha Rao', protected: false }] } },
  }),
}));
vi.mock('@/features/cases/api/case-faces', async (original) => ({
  ...(await original<typeof api>()),
  fetchFaces: vi.fn(),
  confirmFace: vi.fn(),
  rejectFace: vi.fn(),
}));

const pending: api.CaseFace = {
  id: 'face-1',
  status: 'PENDING',
  evidence: { id: 'e1', originalFileName: 'gate.jpg' },
  person: null,
  comparable: true,
  mayConfirm: true,
  suggestions: [{ personId: 'p1', fullName: 'Ravi Kumar', similarity: 0.62, inThisCase: false }],
};

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <FacesTab caseId="c1" />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(api.fetchFaces).mockReset().mockResolvedValue([pending]);
  vi.mocked(api.confirmFace).mockReset().mockResolvedValue();
  vi.mocked(api.rejectFace).mockReset().mockResolvedValue();
});

describe('faces on a case', () => {
  it('offers a resemblance as a question the officer answers', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, it is Ravi Kumar' }));
    await waitFor(() => expect(api.confirmFace).toHaveBeenCalledWith('face-1', 'p1'));
    expect(screen.getByText(/not yet on this case/)).toBeTruthy();
  });

  it('says so when the list may have been cut', async () => {
    vi.mocked(api.fetchFaces).mockResolvedValue(Array.from({ length: 100 }, (_, i) => ({ ...pending, id: `face-${i}` })));
    show();
    expect(await screen.findByRole('note')).toHaveTextContent('Only the first 100 faces are shown.');
  });

  it('does not let a lead officer confirm their own work, and says why', async () => {
    vi.mocked(api.fetchFaces).mockResolvedValue([{ ...pending, mayConfirm: false }]);
    show();
    expect(await screen.findByText(/somebody else has to confirm who it is/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Yes, it is Ravi Kumar' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Person on this case'), { target: { value: 'p2' } });
    expect(screen.getByRole('button', { name: 'Save name' })).toBeDisabled();
  });

  it('lets the officer refuse it', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Not Ravi Kumar' }));
    await waitFor(() => expect(api.rejectFace).toHaveBeenCalledWith('face-1', 'p1'));
  });

  it('lets the officer name the face from the people on the case', async () => {
    show();
    fireEvent.change(await screen.findByLabelText('Person on this case'), { target: { value: 'p2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save name' }));
    await waitFor(() => expect(api.confirmFace).toHaveBeenCalledWith('face-1', 'p2'));
  });

  it('shows why a decision was not saved', async () => {
    vi.mocked(api.confirmFace).mockRejectedValue(new Error('Add this person to the case first.'));
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Yes, it is Ravi Kumar' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Add this person to the case first.');
  });

  it('says so when no face was found', async () => {
    vi.mocked(api.fetchFaces).mockResolvedValue([]);
    show();
    expect(await screen.findByText(/No face has been found/)).toBeTruthy();
  });
});
