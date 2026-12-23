import React from 'react';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PeopleIndex } from '@/features/people/components/people-index';
import { People360Profile } from '@/features/people/components/people-360-profile';

const GET = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api/client', () => ({ apiClient: { GET } }));

const ok = (data: unknown) => ({ data: { success: true, data }, response: { status: 200 } });
const fail = (status: number, message: string) => ({ error: { message }, response: { status } });
const page = (people: unknown[]) => ok({ total: people.length, page: 1, pageSize: 20, people });

const summary = {
  id: 'p1', fullName: 'Server Person', aliases: [], gender: null, status: 'IDENTIFIED',
  isMinor: false, isProtected: false, isRedacted: false, caseCount: 2,
};

const profile = {
  ...summary,
  dateOfBirth: null,
  identitySource: null,
  cases: [],
  assets: { phones: [], bankAccounts: [], vehicles: [] },
  relationships: [],
  faces: [],
  merges: [],
};

/** Names and numbers the screens used to invent. */
const INVENTED = /Rajesh|Pooja|Chhotu|8912|98101|Rohini|Raju|HDFC|Vikram/;

const show = (node: React.ReactElement) =>
  render(<QueryClientProvider client={new QueryClient()}>{node}</QueryClientProvider>);

beforeEach(() => {
  GET.mockReset();
});
afterEach(cleanup);

describe('People list', () => {
  it('shows exactly what the API returned', async () => {
    GET.mockResolvedValue(page([summary]));
    show(<PeopleIndex />);
    expect(await screen.findByText('Server Person')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View profile/ })).toHaveAttribute('href', '/people/p1');
    expect(document.body).not.toHaveTextContent(INVENTED);
    expect(GET).toHaveBeenCalledWith('/api/people', expect.objectContaining({ params: { query: { page: 1 } } }));
  });

  it('shows an error, not an empty list, when the request fails', async () => {
    GET.mockResolvedValue(fail(500, 'Internal server error'));
    show(<PeopleIndex />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load people');
    expect(screen.queryByText(/No people yet|No matching people/)).not.toBeInTheDocument();
  });

  it('treats a response of the wrong shape as a failure', async () => {
    GET.mockResolvedValue(ok({ total: 0 }));
    show(<PeopleIndex />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
  });

  it('says it is empty only after an empty answer, and withholds protected names', async () => {
    GET.mockResolvedValueOnce(page([]));
    show(<PeopleIndex />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    expect(await screen.findByText('No people yet')).toBeInTheDocument();
    cleanup();

    GET.mockResolvedValueOnce(page([{ ...summary, fullName: null, isProtected: true, isRedacted: true }]));
    show(<PeopleIndex />);
    expect(await screen.findByText('Name withheld')).toBeInTheDocument();
  });
});

describe('Person profile', () => {
  it('shows honest empty tabs and no invented content', async () => {
    GET.mockResolvedValue(ok(profile));
    show(<People360Profile personId="p1" />);
    expect(await screen.findByText('Server Person')).toBeInTheDocument();
    for (const [tab, title] of [
      ['Assets (0)', 'No assets to show'],
      ['Relationships (0)', 'No relationships to show'],
      ['Faces (0)', 'No face records'],
      ['Merge history (0)', 'No merge history'],
    ]) {
      fireEvent.click(screen.getByRole('tab', { name: tab }));
      expect(screen.getByText(title)).toBeInTheDocument();
      expect(document.body).not.toHaveTextContent(INVENTED);
    }
  });

  it('distinguishes a missing person from a failed request', async () => {
    GET.mockResolvedValueOnce(fail(404, 'Person not found'));
    show(<People360Profile personId="nobody" />);
    expect(await screen.findByText('Person not found')).toBeInTheDocument();
    cleanup();

    GET.mockResolvedValueOnce(fail(503, 'Service unavailable'));
    show(<People360Profile personId="p1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load this profile');
    expect(screen.queryByRole('tab')).not.toBeInTheDocument();
  });
});
