import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MergeHistory } from '@/features/people/components/merge-history';

const { GET, POST } = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET, POST } }));

const merge = {
  id: 'm1', sourceId: 'p2', targetId: 'p1', sourceName: 'Source', targetName: 'Target',
  reason: 'Same number', mergedByName: 'An Officer', mergedAt: '2026-12-01T00:00:00Z', undoneAt: null,
};
const permitted = (permissions: unknown[]) => GET.mockResolvedValue({ data: { success: true, data: permissions } });
const mayUndo = [{ resource: 'entityResolution', action: 'unmerge' }];

const show = (merges: Array<typeof merge | (Omit<typeof merge, 'undoneAt'> & { undoneAt: string })>) =>
  render(<QueryClientProvider client={new QueryClient()}><MergeHistory merges={merges} /></QueryClientProvider>);

beforeEach(() => {
  GET.mockReset();
  POST.mockReset();
});
afterEach(cleanup);

describe('Merge history', () => {
  it('undoes a merge only after the second press', async () => {
    permitted(mayUndo);
    POST.mockResolvedValue({ data: { success: true }, response: { status: 200 } });
    show([merge]);

    fireEvent.click(await screen.findByRole('button', { name: 'Undo merge' }));
    expect(POST).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Yes, undo' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Reason for undoing'), { target: { value: 'Different fathers' } });
    fireEvent.click(screen.getByRole('button', { name: 'Yes, undo' }));

    await vi.waitFor(() =>
      expect(POST).toHaveBeenCalledWith(
        '/api/entity-resolution/merges/{id}/undo',
        expect.objectContaining({ params: { path: { id: 'm1' } }, body: { reason: 'Different fathers' } }),
      ),
    );
  });

  it('shows why an undo was refused', async () => {
    permitted(mayUndo);
    POST.mockResolvedValue({ error: { message: 'Merge already undone' }, response: { status: 400 } });
    show([merge]);

    fireEvent.click(await screen.findByRole('button', { name: 'Undo merge' }));
    fireEvent.change(screen.getByLabelText('Reason for undoing'), { target: { value: 'Different fathers' } });
    fireEvent.click(screen.getByRole('button', { name: 'Yes, undo' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Merge already undone');
  });

  it('offers no undo without the permission, or for a merge already undone', async () => {
    permitted([]);
    show([merge]);
    await vi.waitFor(() => expect(GET).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Undo merge' })).not.toBeInTheDocument();

    cleanup();
    permitted(mayUndo);
    show([{ ...merge, undoneAt: '2026-12-02T00:00:00Z' }]);
    await vi.waitFor(() => expect(GET).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('button', { name: 'Undo merge' })).not.toBeInTheDocument();
  });
});
