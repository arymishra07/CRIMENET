import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CaseTeam } from '@/features/cases/components/overview/case-team';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), DELETE: vi.fn() }));
const can = vi.hoisted(() => ({ assign: true }));
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));
vi.mock('@/lib/hooks/use-can', () => ({ useCan: () => can.assign }));

const ok = (data: unknown) => ({ data: { success: true, message: 'ok', data }, response: { status: 200 } });
const officers = [{ id: 'u1', name: 'A. Rao', userRole: 'INSPECTOR', assignmentRole: 'OWNER' }];

function show() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CaseTeam caseId="c1" officers={officers} />
    </QueryClientProvider>,
  );
}

describe('Case team', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    can.assign = true;
    api.GET.mockResolvedValue(ok([{ id: 'u2', name: 'M. Khan', role: 'INSPECTOR' }]));
    api.POST.mockResolvedValue(ok(null));
    api.DELETE.mockResolvedValue(ok(null));
  });

  it('adds the chosen officer to the case', async () => {
    show();
    await screen.findByRole('option', { name: 'M. Khan' });
    fireEvent.change(screen.getByLabelText('Officer to add'), { target: { value: 'u2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add to case' }));
    await waitFor(() =>
      expect(api.POST).toHaveBeenCalledWith(
        '/api/cases/{caseId}/team',
        expect.objectContaining({ body: { userId: 'u2', role: 'CO_INVESTIGATOR' } }),
      ),
    );
  });

  it('says that an account that only uploads can do nothing else on the case', async () => {
    api.GET.mockResolvedValue(ok([{ id: 'u3', name: 'Asha', role: 'UPLOADER' }]));
    show();
    await screen.findByRole('option', { name: 'Asha' });
    fireEvent.change(screen.getByLabelText('Officer to add'), { target: { value: 'u3' } });
    expect(screen.getByText('Can only hand files in')).toBeInTheDocument();
    expect(screen.queryByLabelText('Their part')).not.toBeInTheDocument();
  });

  it('asks before removing, and shows the reason when the server refuses', async () => {
    api.DELETE.mockResolvedValue({
      error: { success: false, message: 'A case keeps at least one owner. Add another owner first.' },
      response: { status: 409 },
    });
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(api.DELETE).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove A. Rao' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('at least one owner');
  });

  it('is not shown to someone who may not assign officers', () => {
    can.assign = false;
    const { container } = show();
    expect(container).toBeEmptyDOMElement();
    expect(api.GET).not.toHaveBeenCalled();
  });
});
