import React, { Suspense } from 'react';
import { act, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CaseDetailPage from '@/app/(protected)/cases/[caseId]/page';

const { GET } = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { GET }, typedApiClient: { GET } }));
// What stands around the buttons has tests of its own.
vi.mock('@/features/cases/components/case-heading', () => ({ CaseHeading: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/features/cases/components/case-workspace-tabs', () => ({ CaseWorkspaceTabs: () => null }));
vi.mock('@/features/agent-chat/components/agent-chat-panel', () => ({ AgentChatPanel: () => null }));
vi.mock('@/components/cases/export-dialog', () => ({ ExportDialog: () => null }));

let rights: { resource: string; action: string }[];
beforeEach(() => {
  GET.mockReset().mockImplementation(async (path: string) => ({
    data: { data: path.endsWith('permissions') ? rights : { id: 'c1', firNumber: '12', firYear: 2026 } }, response: { status: 200 },
  }));
});

async function open() {
  await act(async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Suspense><CaseDetailPage params={Promise.resolve({ caseId: 'c1' })} /></Suspense>
      </QueryClientProvider>,
    );
  });
  await screen.findByRole('link', { name: 'Link chart' });
}
const links = () => screen.getAllByRole('link').map((link) => [link.textContent?.trim(), link.getAttribute('href')]);

describe('the ways from a case to its records', () => {
  it('lead to its phone records, its money trail and its place with the case already chosen', async () => {
    rights = ['cdr', 'money', 'map'].map((resource) => ({ resource, action: 'read' }));
    await open();
    await screen.findByRole('link', { name: 'Map' });
    expect(links()).toEqual([
      ['Link chart', '/cases/c1/graph'], ['Phone records', '/cdr?caseId=c1'], ['Money trail', '/money?caseId=c1'], ['Map', '/map?caseId=c1'],
    ]);
  });

  it('are not offered to a role that is refused there, such as a forensic expert', async () => {
    rights = [{ resource: 'case', action: 'read' }, { resource: 'evidence', action: 'read' }];
    await open();
    await act(async () => { await new Promise((done) => setTimeout(done, 50)); });
    expect(links()).toEqual([['Link chart', '/cases/c1/graph']]);
  });
});
