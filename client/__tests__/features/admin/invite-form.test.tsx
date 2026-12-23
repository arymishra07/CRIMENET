import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InviteForm, ROLES } from '@/features/admin/components/invite-form';

const invite = vi.hoisted(() => vi.fn());
vi.mock('@/features/admin/api/use-accounts', () => ({
  useStations: () => ({ data: [{ id: 's1', name: 'Kotwali' }] }),
  useInvite: () => ({ mutate: invite, isPending: false }),
}));

const show = (role: string) => {
  render(<InviteForm />);
  fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'new@example.test' } });
  fireEvent.change(screen.getByLabelText('Role'), { target: { value: role } });
  return screen.getByRole('button', { name: 'Add invitation' });
};

beforeEach(() => invite.mockReset());

describe('inviting somebody', () => {
  it('offers every designation the server has', () => {
    const table = readFileSync(resolve(process.cwd(), '../server/docs/rbac-matrix.md'), 'utf8').split(/\r?\n/).find((line) => line.startsWith('|'))!;
    expect([...ROLES].sort()).toEqual(table.split('|').slice(2, -1).map((cell) => cell.trim()).sort());
  });

  it.each(['STATION_HEAD', 'CYBER_SECURITY_HEAD', 'UPLOADER'])('asks %s for a station', (role) => {
    const send = show(role);
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Police station'), { target: { value: 's1' } });
    fireEvent.click(send);
    expect(invite).toHaveBeenCalledWith({ email: 'new@example.test', role, policeStationId: 's1' }, expect.anything());
  });

  it('asks a public prosecutor for none', () => {
    fireEvent.click(show('PROSECUTOR'));
    expect(invite).toHaveBeenCalledWith({ email: 'new@example.test', role: 'PROSECUTOR', policeStationId: null }, expect.anything());
  });
});
