/** The mark that protects a person, on the People tab and the page of the person. */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaseHeading } from '@/features/cases/components/case-heading';
import { ChangeSections } from '@/features/cases/components/overview/change-sections';
import { PeopleTab } from '@/features/cases/components/tabs/people-tab';
import { People360Profile } from '@/features/people/components/people-360-profile';
import { standingWords, takesAway } from '@/features/people/lib/protection';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));

const ok = (data: unknown, message = 'Done.') => ({ data: { success: true, message, data }, response: { status: 200 } });
const LINK = '/api/people/links/{linkId}/protection';
const OPEN = { key: 'link-1', personId: 'p1', name: 'Ruhani Testwala', aliases: [], roles: ['VICTIM'], protected: false, shown: false, mark: null, sameName: false };
const HIDDEN = { ...OPEN, personId: null, name: null, protected: true, mark: { sensitivity: 'VICTIM_SEXUAL_OFFENCE', under18: false } };
const UNMARKED = {
  caseId: 'c1', sensitivity: 'NONE', under18: false, version: 0, elsewhere: false, sameName: false, sections: [], mayChange: true, mayTakeAway: true, history: [],
};
const MARKED = {
  ...UNMARKED, sensitivity: 'VICTIM_SEXUAL_OFFENCE', version: 1, sections: ['BNS_64'],
  history: [{
    id: 'm1', at: '2026-12-05T10:00:00.000Z', from: { sensitivity: 'NONE', under18: false }, to: { sensitivity: 'VICTIM_SEXUAL_OFFENCE', under18: false },
    origin: 'PROGRAM', by: null, reason: null, sections: ['BNS_64'],
  }],
};
const RIGHTS = [{ resource: 'person', action: 'viewSensitive' }, { resource: 'case', action: 'update' }];

let person: object;
let protection: object;
let rights: object[];
const inCase = () => ({ people: { total: 1, protectedCount: (person as typeof OPEN).protected ? 1 : 0, items: [person] } });

function show(node: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
  return client;
}
const panel = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /^Protection:/ }));
  return within(await screen.findByRole('region', { name: 'Protection of this person' }));
};

beforeEach(() => {
  person = OPEN;
  protection = UNMARKED;
  rights = RIGHTS;
  api.GET.mockReset().mockImplementation(async (path: string) =>
    path === '/api/me/permissions' ? { data: { data: rights }, response: { status: 200 } } : ok(path === LINK ? protection : inCase()));
  api.POST.mockReset().mockResolvedValue(ok({}));
  api.PATCH.mockReset().mockResolvedValue(ok({}));
});
afterEach(cleanup);

describe('marking a person on the People tab', () => {
  it('needs no reason to protect, and says what a mark does and does not do', async () => {
    show(<PeopleTab caseId="c1" />);
    expect(await screen.findByText('Nobody in this case is protected.')).toBeInTheDocument();
    const form = await panel();
    expect(form.getByText(/A mark hides the name/)).toHaveTextContent('from you as well');
    expect(form.getByText(/does not change the papers/)).toBeInTheDocument();
    expect(form.getByRole('button', { name: 'Save' })).toBeDisabled();

    fireEvent.click(form.getByRole('radio', { name: 'Victim of a sexual offence' }));
    expect(form.queryByRole('textbox')).toBeNull();
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith(LINK, expect.objectContaining({
      params: { path: { linkId: 'link-1' } }, body: { sensitivity: 'VICTIM_SEXUAL_OFFENCE', under18: false, version: 0 },
    })));
  });

  it('asks why when protection is taken away or another kind is put in its place', async () => {
    [person, protection] = [HIDDEN, MARKED];
    show(<PeopleTab caseId="c1" />);
    expect(await screen.findByText('1 person in this case is protected.')).toBeInTheDocument();
    expect(screen.getByText('Protected: Victim of a sexual offence.')).toBeInTheDocument();
    const form = await panel();
    fireEvent.click(form.getByRole('radio', { name: 'None of these' }));
    const save = form.getByRole('button', { name: 'Save' });
    fireEvent.change(form.getByRole('textbox'), { target: { value: 'too short' } });
    expect(save).toBeDisabled();
    fireEvent.change(form.getByRole('textbox'), { target: { value: 'Entered for the wrong person' } });
    fireEvent.click(save);
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith(LINK, expect.objectContaining({
      body: { sensitivity: 'NONE', under18: false, version: 1, reason: 'Entered for the wrong person' },
    })));
  });

  it('shows who decided, when in India, and because of which section', async () => {
    [person, protection] = [HIDDEN, MARKED];
    show(<PeopleTab caseId="c1" />);
    const steps = (await panel()).getByRole('list', { name: 'Decisions so far' });
    expect(steps).toHaveTextContent('Not marked → Victim of a sexual offence');
    expect(steps).toHaveTextContent(/05 Dec 2026, 15:30 IST, set by the program because of section BNS 64/);
  });

  it('shows the refusal of the server, and offers no form to a reader of the case', async () => {
    api.POST.mockResolvedValue({ error: { message: 'Somebody has changed this mark in the meantime.' }, response: { status: 409 } });
    show(<PeopleTab caseId="c1" />);
    const form = await panel();
    fireEvent.click(form.getByRole('checkbox'));
    fireEvent.click(form.getByRole('button', { name: 'Save' }));
    expect(await form.findByRole('alert')).toHaveTextContent('Somebody has changed this mark in the meantime.');
    cleanup();

    protection = { ...MARKED, mayChange: false, mayTakeAway: false };
    show(<PeopleTab caseId="c1" />);
    expect((await panel()).queryByRole('button', { name: 'Save' })).toBeNull();
  });

  it('says why a name is hidden that nobody marked here', async () => {
    person = { ...HIDDEN, mark: null, sameName: true };
    show(<PeopleTab caseId="c1" />);
    expect(await screen.findByText('Protected: same name as a protected person of this case.')).toBeInTheDocument();
    cleanup();
    person = { ...HIDDEN, mark: null };
    show(<PeopleTab caseId="c1" />);
    expect(await screen.findByText('Protected: marked in another case.')).toBeInTheDocument();
  });
});

describe('"Show the name"', () => {
  it('sends the entry in the case and a reason, then drops everything that was loaded with the name hidden', async () => {
    person = HIDDEN;
    const client = show(<PeopleTab caseId="c1" />);
    client.setQueryData(['timeline', 'c1'], 'loaded before');
    fireEvent.click(await screen.findByRole('button', { name: /^Show the name:/ }));
    expect(screen.getByText(/until you sign out, nobody else does/)).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'To send her the summons' } });
    person = { ...OPEN, protected: true, shown: true, mark: HIDDEN.mark };
    fireEvent.click(screen.getByRole('button', { name: 'Show the name' }));
    expect(await screen.findByText('Ruhani Testwala')).toBeInTheDocument();
    expect(api.POST).toHaveBeenCalledWith('/api/unmask', expect.objectContaining({ body: { personCaseId: 'link-1', reason: 'To send her the summons' } }));
    expect(screen.getByText(/You opened this name. It is hidden again when you sign out./)).toBeInTheDocument();
    expect(client.getQueryData(['timeline', 'c1'])).toBeUndefined();
  });

  it('is not offered without the right', async () => {
    [person, rights] = [HIDDEN, []];
    show(<PeopleTab caseId="c1" />);
    await screen.findByRole('button', { name: /^Protection:/ });
    expect(screen.queryByRole('button', { name: /^Show the name/ })).toBeNull();
  });

  it('is offered on the page of the person, for the case that hides them, with one mark for each case', async () => {
    const link = { firNumber: '7', firYear: 2026, offenseType: 'Theft', status: 'OPEN', classification: 'ROUTINE', policeStation: 'Sample', sensitivity: 'NONE' };
    const profile = {
      id: 'p1', fullName: null, aliases: [], gender: null, status: 'IDENTIFIED', dateOfBirth: null, identitySource: null, isMinor: false, isProtected: true, isRedacted: true, caseCount: 2,
      cases: [
        { ...link, linkId: 'other', caseId: 'c2', role: 'WITNESS' },
        { ...link, linkId: 'victim', caseId: 'c1', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE' },
        { ...link, linkId: 'witness', caseId: 'c1', role: 'WITNESS', sensitivity: 'VICTIM_SEXUAL_OFFENCE' },
      ],
      assets: { phones: [], bankAccounts: [], vehicles: [] }, relationships: [], faces: [], merges: [],
    };
    api.GET.mockImplementation(async (path: string) => (path === '/api/me/permissions' ? { data: { data: RIGHTS }, response: { status: 200 } } : ok(profile)));
    show(<People360Profile personId="p1" />);
    expect(await screen.findAllByRole('button', { name: /^Protection:/ })).toHaveLength(2);
    fireEvent.click(await screen.findByRole('button', { name: /^Show the name:/ }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'To send her the summons' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show the name' }));
    await waitFor(() => expect(api.POST).toHaveBeenCalledWith('/api/unmask', expect.objectContaining({ body: { personCaseId: 'victim', reason: 'To send her the summons' } })));
  });
});

describe('the case', () => {
  it('says in its heading how many people are protected', async () => {
    person = HIDDEN;
    show(<CaseHeading id="c1" firNumber="7" firYear={2026} status="OPEN" />);
    expect(await screen.findByText('1 person protected')).toBeInTheDocument();
  });

  it('gets other sections, with what that does to its victims', async () => {
    api.GET.mockResolvedValue(ok([{ id: 's64', code: 'BNS_64', act: 'BNS', title: 'Sample section' }]));
    show(<ChangeSections caseId="c1" sections={[{ id: 's303', code: 'BNS_303', act: 'BNS', title: 'Theft' }]} />);
    fireEvent.click(screen.getByRole('button', { name: 'Change the sections' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: /BNS 64/ }));
    expect(screen.getByText(/victims of this case are protected at once/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save the sections' }));
    await waitFor(() => expect(api.PATCH).toHaveBeenCalledWith('/api/cases/{id}', expect.objectContaining({ params: { path: { id: 'c1' } }, body: { offenceSectionIds: ['s303', 's64'] } })));
  });
});

describe('the words', () => {
  it('name the kind and the age, and know what counts as taking protection away', () => {
    expect(standingWords({ sensitivity: 'CHILD_IN_CONFLICT', under18: true })).toBe('Child in conflict with the law, under 18');
    expect(standingWords({ sensitivity: 'NONE', under18: true })).toBe('Under 18');
    const [none, child] = [{ sensitivity: 'NONE', under18: false }, { sensitivity: 'CHILD_IN_CONFLICT', under18: true }] as const;
    expect([takesAway(none, child), takesAway(child, none), takesAway(child, { ...child, sensitivity: 'CHILD_VICTIM_WITNESS' }), takesAway(child, { ...child, under18: false })])
      .toEqual([false, true, true, true]);
  });
});
