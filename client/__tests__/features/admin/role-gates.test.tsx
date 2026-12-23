import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UsersLayout from '@/app/(protected)/admin/users/layout';
import AuditLogLayout from '@/app/(protected)/admin/audit-log/layout';
import ErasureLayout from '@/app/(protected)/admin/erasure/layout';
import SecondReaderLayout from '@/app/(protected)/admin/second-reader/layout';
import UploadsLayout from '@/app/(protected)/uploads/layout';
import ReleasedLayout from '@/app/(protected)/released/layout';
import StationLayout from '@/app/(protected)/station/layout';
import OutsideChangesLayout from '@/app/(protected)/outside-changes/layout';
import { oversightItems } from '@/components/app-shell/nav-items';

const { GET, replace } = vi.hoisted(() => ({ GET: vi.fn(), replace: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET } }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));

/** What GET /api/me/permissions lists for each role, as far as these pages care. */
const ROLES = {
  ADMIN: ['audit', 'auditLog', 'userManagement', 'erasure', 'system', 'outsideChange'],
  AUDIT_LOGGER: ['audit', 'auditLog', 'outsideChange'],
  SUPERVISOR: ['auditLog', 'user', 'erasure', 'outsideChange'],
  INSPECTOR: ['case'],
  STATION_HEAD: ['auditLog', 'user', 'erasure', 'signInSecurity', 'appointment', 'outsideChange'],
  CYBER_SECURITY_HEAD: ['signInSecurity', 'stationLog', 'outsideChange'],
  UPLOADER: ['uploadReceipt'],
  PROSECUTOR: ['releasedPackage'],
};

function show(role: keyof typeof ROLES, Layout: typeof UsersLayout) {
  GET.mockResolvedValue({ data: { data: ROLES[role].map((resource) => ({ resource, action: ({ erasure: 'approve', system: 'config' } as Record<string, string>)[resource] ?? 'read' })) } });
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Layout>the page</Layout>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  GET.mockReset();
  replace.mockReset();
});

describe.each([
  ['users', UsersLayout, ['ADMIN']],
  ['audit log', AuditLogLayout, ['ADMIN', 'AUDIT_LOGGER']],
  ['erasure requests', ErasureLayout, ['ADMIN', 'SUPERVISOR', 'STATION_HEAD']],
  ['second reader', SecondReaderLayout, ['ADMIN']],
  ['hand in files', UploadsLayout, ['UPLOADER']],
  ['released reports', ReleasedLayout, ['PROSECUTOR']],
  ['station', StationLayout, ['STATION_HEAD', 'CYBER_SECURITY_HEAD']],
  ['outside changes', OutsideChangesLayout, ['ADMIN', 'AUDIT_LOGGER', 'SUPERVISOR', 'STATION_HEAD', 'CYBER_SECURITY_HEAD']],
] as const)('the %s page', (_name, Layout, allowed) => {
  it.each(Object.keys(ROLES) as (keyof typeof ROLES)[])('for %s', async (role) => {
    show(role, Layout);
    if ((allowed as readonly string[]).includes(role)) {
      expect(await screen.findByText('the page')).toBeInTheDocument();
      expect(replace).not.toHaveBeenCalled();
    } else {
      await waitFor(() => expect(replace).toHaveBeenCalledWith('/forbidden'));
      expect(screen.queryByText('the page')).not.toBeInTheDocument();
    }
  });
});

it('links the audit log only for those who may open it', () => {
  expect(oversightItems.find((item) => item.href === '/admin/audit-log')?.resource).toBe('audit');
});
