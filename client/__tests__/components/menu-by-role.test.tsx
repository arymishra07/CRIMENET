import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import HomePage from '@/app/(protected)/home/page';
import { adminItems, oversightItems, visibleItems, workItems, type Permission } from '@/components/app-shell/nav-items';
import { roleName } from '@/lib/roles';

const { replace, may } = vi.hoisted(() => ({ replace: vi.fn(), may: { permissions: [] as { resource: string; action: string }[] } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
vi.mock('@/lib/hooks/use-can', () => ({ useCan: () => false, usePermissions: () => ({ data: may.permissions, isPending: false }) }));
vi.mock('@/features/dashboard/api/use-dashboard-summary', () => ({
  useDashboardSummary: () => ({ data: { role: 'INSPECTOR', cases: null, files: null, toDecide: null, myRequests: null, security: null, accounts: null, generatedAt: '2026-12-23T06:00:00Z' } }),
}));

/** The rights of every designation, from the table the server's own test writes: | **case** | read(station)<br>create(station) | ... */
const rows = readFileSync(resolve(process.cwd(), '../server/docs/rbac-matrix.md'), 'utf8').split(/\r?\n/).filter((line) => line.startsWith('|')).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
const permissionsOf = (role: string): Permission[] => {
  const column = rows[0]!.indexOf(role);
  return rows.slice(2).flatMap((cells) => (cells[column] === '-' ? [] : cells[column]!.split('<br>').map((right) => ({ resource: cells[0]!.replaceAll('*', ''), action: right.split('(')[0]! }))));
};
const menuOf = (role: string) => [workItems, oversightItems, adminItems].flatMap((items) => visibleItems(items, permissionsOf(role)).map(({ title }) => title));

const OFFICER = ['Home', 'Cases', 'People', 'Link chart', 'Map', 'Phone records', 'Money trail', 'Verify a file', 'Access requests'];
const MENUS: Record<string, string[]> = {
  INSPECTOR: OFFICER,
  SUPERVISOR: [...OFFICER, 'Erasure requests', 'Outside changes'],
  STATION_HEAD: [...OFFICER, 'Station', 'Erasure requests', 'Outside changes'],
  ANALYST: OFFICER.slice(0, 8),
  FORENSIC_EXPERT: ['Home', 'Cases', 'People', 'Link chart', 'Verify a file'],
  ADMIN: ['Home', 'Erasure requests', 'Outside changes', 'Audit log', 'Ledger', 'Users', 'Second reader'],
  AUDIT_LOGGER: ['Home', 'Outside changes', 'Audit log', 'Ledger'],
  CYBER_SECURITY_HEAD: ['Station', 'Outside changes'],
  UPLOADER: ['Hand in files'],
  PROSECUTOR: ['Released reports'],
};

describe('the menu', () => {
  it('is known for every designation the server has', () => {
    expect(Object.keys(MENUS).sort()).toEqual(rows[0]!.slice(1).sort());
  });

  it.each(Object.entries(MENUS))('of %s', (role, menu) => {
    expect(menuOf(role)).toEqual(menu);
  });
});

describe('the home page', () => {
  beforeEach(() => replace.mockReset());

  it.each([['UPLOADER', '/uploads'], ['PROSECUTOR', '/released'], ['CYBER_SECURITY_HEAD', '/station']])('of %s is a page of their own', async (role, page) => {
    may.permissions = permissionsOf(role);
    render(<HomePage />);
    await waitFor(() => expect(replace).toHaveBeenCalledWith(page));
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });

  it.each(['INSPECTOR', 'STATION_HEAD', 'ADMIN'])('of %s stays', (role) => {
    may.permissions = permissionsOf(role);
    render(<HomePage />);
    expect(screen.getByRole('heading', { name: 'Home' })).toBeInTheDocument();
    expect(replace).not.toHaveBeenCalled();
  });
});

it('names the designations as people do', () => {
  expect(['STATION_HEAD', 'CYBER_SECURITY_HEAD', 'UPLOADER', 'PROSECUTOR', 'FORENSIC_EXPERT'].map(roleName)).toEqual(['Station head (SHO)', 'Cyber security head', 'Upload only', 'Public prosecutor', 'Forensic expert']);
});
