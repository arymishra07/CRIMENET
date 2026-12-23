/** "Is this an FIR?" is asked before a paper is sent, and again where the answer and the paper do not agree. */
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CaseHealth } from '@/features/cases/components/overview/case-health';
import { FirPanel } from '@/features/evidence/components/upload/fir-panel';
import { MarkAsFir } from '@/features/evidence/components/upload/fir-answer';
import { UploadWizard } from '@/features/evidence/components/upload/upload-wizard';

const api = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: api, typedApiClient: api }));

const PDF = 'application/pdf';
const paper = (name: string, type = PDF) => new File(['x'], name, { type });
const stored = (id: string, more = {}) => ({
  id, fileName: `${id}.pdf`, uploadedAt: '2026-12-21T04:00:00.000Z', uploadedBy: 'A', beforeCase: false, scanState: 'CLEAN', locked: false, question: null, note: null, ofOtherMatter: false, answers: [], ...more,
});
const said = (answer: string, more = {}) => ({ number: 1, answer, atUpload: true, reason: null, by: 'Asha Rao', at: '2026-12-21T05:00:00.000Z', ...more });
let fir: Record<string, unknown>;
let firNote: string | null;
/** What was sent: the name of each file with everything that stood ahead of it. */
let sent: Array<Record<string, string>>;

beforeEach(() => {
  fir = { current: null, others: [], asked: [], choices: [] };
  firNote = null;
  sent = [];
  api.GET.mockReset().mockImplementation(async (path: string) => {
    const data = { '/api/me/permissions': [{ resource: 'evidence', action: 'upload' }], '/api/evidence/cases/{caseId}': { items: [], firs: [] }, '/api/cases/{caseId}/fir': fir }[path];
    return data ? { data: { data }, response: { status: 200 } } : { error: { message: 'down' }, response: { status: 500 } };
  });
  api.POST.mockReset().mockImplementation(async (path: string, options: { bodySerializer?: () => FormData; params: { query?: { sourceType?: string } } }) => {
    if (path !== '/api/evidence/cases/{caseId}') return { data: { data: fir }, response: { status: 201 } };
    const form = [...options.bodySerializer!().entries()];
    expect(form.at(-1)![0]).toBe('file'); // the server takes the fields for the file that follows
    const { name } = form.at(-1)![1] as File;
    sent.push({ name, ...(options.params.query?.sourceType && { sourceType: options.params.query.sourceType }), ...Object.fromEntries(form.slice(0, -1) as Array<[string, string]>) });
    return { data: { data: { results: [{ fileName: name, evidenceFileId: name, status: 'QUEUED', firNote }] } } };
  });
});
afterEach(cleanup);

const show = (node: React.ReactNode) =>
  render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{node}</QueryClientProvider>);
const wizard = (only?: 'FIR') => show(<UploadWizard caseId="case-1" only={only} />);
const choose = (...files: File[]) => fireEvent.change(screen.getByLabelText(/Evidence files|FIR file/), { target: { files } });
const question = (name: string) => screen.getByRole('group', { name: `Is this an FIR? ${name}` });
const pick = (name: string, answer: string) => fireEvent.click(within(question(name)).getByRole('radio', { name: answer }));
const send = () => screen.getByRole('button', { name: /^Send/ });

describe('a paper in the upload window', () => {
  it.each([
    ['No', 'NOT_FIR'], ['Yes, the FIR of this case', 'THIS_CASE'], ['Yes, an FIR of another matter', 'OTHER_MATTER'],
  ])('is sent only once somebody has answered: %s', async (words, firAnswer) => {
    wizard();
    choose(paper('letter.pdf'));
    const choices = within(question('letter.pdf')).getAllByRole('radio');
    expect(choices.map((choice) => (choice as HTMLInputElement).labels![0]!.textContent)).toEqual(['No', 'Yes, the FIR of this case', 'Yes, an FIR of another matter']);
    for (const choice of choices) expect(choice).not.toBeChecked();
    expect(send()).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('1 file waits for an answer and has not been sent.');
    fireEvent.click(send());
    expect(sent).toEqual([]);

    pick('letter.pdf', words);
    fireEvent.click(send());
    await waitFor(() => expect(sent).toEqual([{ name: 'letter.pdf', firAnswer }]));
    expect(await screen.findByText('Received. Status: queued')).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: /Is this an FIR/ })).toBeNull();
  });

  it('can be answered with the keyboard: native buttons of one group each, and the way on is a button', () => {
    wizard();
    choose(paper('one.pdf'), paper('two.docx', ''));
    const [one, two] = ['one.pdf', 'two.docx'].map((name) => within(question(name)).getAllByRole('radio') as HTMLInputElement[]);
    for (const radio of [...one!, ...two!]) expect([radio.tagName, radio.type, radio.tabIndex]).toEqual(['INPUT', 'radio', 0]);
    expect(new Set(one!.map(({ name }) => name)).size).toBe(1);
    expect(one![0]!.name).not.toBe(two![0]!.name);
    expect(send().tagName).toBe('BUTTON');
    expect(send()).toHaveAccessibleDescription(/2 files wait for an answer/);
  });

  it('gives one answer to all files that have none yet, and leaves the others alone', async () => {
    wizard();
    choose(paper('fir.pdf'), paper('bill.pdf'), paper('reply.doc', ''));
    pick('fir.pdf', 'Yes, the FIR of this case');
    fireEvent.click(within(screen.getByRole('group', { name: 'One answer for the 2 files without one' })).getByRole('button', { name: 'No' }));
    expect(screen.queryByRole('group', { name: /One answer for/ })).toBeNull();
    fireEvent.click(send());
    await waitFor(() => expect(sent).toEqual([
      { name: 'fir.pdf', firAnswer: 'THIS_CASE' }, { name: 'bill.pdf', firAnswer: 'NOT_FIR' }, { name: 'reply.doc', firAnswer: 'NOT_FIR' },
    ]));
  });

  it('can be taken out again before it is sent', () => {
    wizard();
    choose(paper('wrong.pdf'));
    fireEvent.click(screen.getByRole('button', { name: 'Do not send wrong.pdf' }));
    expect(screen.queryByRole('group', { name: /Is this an FIR/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    expect(sent).toEqual([]);
  });

  it('says that a complaint without the printed form is an FIR too', () => {
    wizard();
    choose(paper('letter.pdf'));
    expect(screen.getByText(/typed or written by hand, without the printed form/)).toBeInTheDocument();
  });

  it('shows what the server says when the answer is not what the case had on record', async () => {
    firNote = 'Another answer about this file was already on record.';
    wizard();
    choose(paper('letter.pdf'));
    pick('letter.pdf', 'No');
    fireEvent.click(send());
    expect(await screen.findByText(firNote)).toBeInTheDocument();
  });
});

describe('what is not asked about', () => {
  it('a photograph, a picture of no kind, a table and a recording go at once, while a paper beside them waits', async () => {
    wizard();
    choose(paper('street.jpg', 'image/jpeg'), paper('calls.csv', 'text/csv'), paper('note.wav', 'audio/wav'), paper('letter.pdf'));
    await waitFor(() => expect(sent.map(({ name }) => name)).toEqual(['street.jpg', 'calls.csv', 'note.wav']));
    expect(sent.some((file) => 'firAnswer' in file)).toBe(false);
    expect(screen.getAllByRole('group', { name: /Is this an FIR/ })).toHaveLength(1);
  });

  it('a picture that was given as a paper is asked about', async () => {
    wizard();
    fireEvent.change(await screen.findByLabelText('Type of record'), { target: { value: 'BANK_STATEMENT' } });
    choose(paper('page.jpg', 'image/jpeg'));
    expect(question('page.jpg')).toBeInTheDocument();
    expect(sent).toEqual([]);
  });

  it('a file of the type FIR, also when the type is chosen after the file', async () => {
    wizard();
    choose(paper('late.pdf'));
    fireEvent.change(await screen.findByLabelText('Type of record'), { target: { value: 'FIR' } });
    expect(screen.queryByRole('group', { name: /Is this an FIR/ })).toBeNull();
    fireEvent.click(send());
    await waitFor(() => expect(sent).toEqual([{ name: 'late.pdf', sourceType: 'FIR' }]));
    choose(paper('next.pdf'));
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ name: 'next.pdf', sourceType: 'FIR' });
  });

  it('a file of "Upload FIR"', async () => {
    wizard('FIR');
    choose(paper('fir.pdf'));
    await waitFor(() => expect(sent).toEqual([{ name: 'fir.pdf', sourceType: 'FIR' }]));
  });
});

describe('the panel of the FIR', () => {
  const panel = () => show(<FirPanel caseId="case-1" />);
  const fill = (name: string, answer: string, reason?: string) => {
    fireEvent.change(screen.getByLabelText(`Answer for ${name}`), { target: { value: answer } });
    if (reason) fireEvent.change(screen.getByLabelText(`Reason for the answer about ${name}`), { target: { value: reason } });
  };

  it('asks about a paper that came without an answer', async () => {
    fir = { ...fir, asked: [stored('sent', { question: 'NOT_ASKED' })] };
    panel();
    expect(await screen.findByText(/Nobody has said yet whether this is an FIR\. .* Until this is answered it is not used as proof/)).toBeInTheDocument();
    expect(await screen.findByLabelText('Answer for sent.pdf')).toBeInTheDocument();
  });

  it('says that the answer and the paper disagree, shows who said it, and takes no answer without a reason', async () => {
    fir = { ...fir, asked: [stored('typed', { question: 'DISAGREES', answers: [said('NOT_FIR')] })] };
    panel();
    expect(await screen.findByText(/An officer said "Not an FIR", but it looks like one/)).toBeInTheDocument();
    expect(screen.getByText(/Not an FIR, said at upload by Asha Rao on/)).toBeInTheDocument();
    const save = await screen.findByRole('button', { name: 'Save answer' });
    for (const answer of ['NOT_FIR', 'THIS_CASE', 'OTHER_MATTER']) {
      fill('typed.pdf', answer);
      expect(save).toBeDisabled();
    }
    fill('typed.pdf', 'THIS_CASE', 'It is a typed complaint');
    fireEvent.click(save);
    await waitFor(() => expect(api.POST.mock.calls[0]![1].body).toEqual({ evidenceFileId: 'typed', answer: 'THIS_CASE', reason: 'It is a typed complaint', answersSeen: 1 }));
  });

  it('says the same of a file that is on record as an FIR', async () => {
    fir = { ...fir, current: stored('first', { question: 'DISAGREES', answers: [said('NOT_FIR')] }) };
    panel();
    expect(await screen.findByText(/An officer said "Not an FIR", but it is on record as an FIR/)).toBeInTheDocument();
  });

  it('asks an officer when an account that only hands files in called evidence of the case an FIR', async () => {
    fir = { ...fir, asked: [stored('bill', { question: 'DISAGREES', answers: [said('THIS_CASE', { number: 2, by: 'Upload desk' }), said('NOT_FIR')] })] };
    panel();
    expect(await screen.findByText(/said "The FIR of this case", but it is not on record as one here\. Both stay on record/)).toBeInTheDocument();
    // The answer changed nothing, so it takes nothing away either.
    expect(screen.queryByText(/not used as proof/)).not.toBeInTheDocument();
    const save = await screen.findByRole('button', { name: 'Save answer' });
    fill('bill.pdf', 'NOT_FIR');
    expect(save).toBeDisabled();
    fill('bill.pdf', 'NOT_FIR', 'It is a bill');
    fireEvent.click(save);
    await waitFor(() => expect(api.POST.mock.calls[0]![1].body).toEqual({ evidenceFileId: 'bill', answer: 'NOT_FIR', reason: 'It is a bill', answersSeen: 2 }));
  });

  it('does not list every bill that was answered for at upload, but one that an officer answered for later', async () => {
    fir = { ...fir, asked: [stored('bill', { answers: [said('NOT_FIR')] }), stored('guide', { answers: [said('NOT_FIR', { atUpload: false, reason: 'A page of a guide' })] })] };
    panel();
    expect(await screen.findByText('guide.pdf')).toBeInTheDocument();
    expect(screen.queryByText('bill.pdf')).toBeNull();
  });

  it('leaves the correction of an answer given at upload to the file itself, which knows that answer', async () => {
    fir = { ...fir, asked: [stored('bill', { answers: [said('NOT_FIR')] })] };
    show(<MarkAsFir caseId="case-1" fileId="bill" fileName="bill.pdf" />);
    expect(await screen.findByText(/Not an FIR, said at upload by Asha Rao/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Correct this answer' }));
    fill('bill.pdf', 'THIS_CASE');
    fireEvent.click(screen.getByRole('button', { name: 'Save answer' }));
    await waitFor(() => expect(api.POST.mock.calls[0]![1].body).toEqual({ evidenceFileId: 'bill', answer: 'THIS_CASE', answersSeen: 1 }));
  });
});

it('the case says how many files are no proof yet', () => {
  render(<CaseHealth evidence={{ total: 3, byStatus: { COMPLETED: 3 }, waiting: 2 }} pendingReviews={0} />);
  expect(screen.getByText(/2 of these are not proof yet: nobody has said whether they are an FIR/)).toBeInTheDocument();
});

describe('several papers from before the question was asked', () => {
  const old = (id: string, more = {}) => stored(id, { question: 'NOT_ASKED', note: 'Nobody has said yet whether this is an FIR.', ...more });
  const answers = () => api.POST.mock.calls.filter(([path]) => path === '/api/cases/{caseId}/fir/answers').map(([, options]) => options.body);
  const list = () => screen.findByRole('form', { name: 'Papers that are not an FIR' });

  it('get one reason, each its own answer, and nothing is ticked beforehand', async () => {
    fir = { ...fir, asked: [old('bill'), old('letter'), old('statement')] };
    show(<FirPanel caseId="case-1" />);
    const form = within(await list());
    for (const box of form.getAllByRole('checkbox')) expect(box).not.toBeChecked();
    const save = form.getByRole('button', { name: 'Say that they are not an FIR' });
    expect(save).toBeDisabled();
    fireEvent.click(form.getByRole('checkbox', { name: 'bill.pdf' }));
    fireEvent.click(form.getByRole('checkbox', { name: 'statement.pdf' }));
    expect(save).toBeDisabled();
    fireEvent.change(form.getByLabelText('Why these papers are not an FIR'), { target: { value: 'Papers of the bank' } });
    expect(save).toHaveTextContent('Say that 2 are not an FIR');
    fireEvent.click(save);
    await waitFor(() => expect(answers()).toEqual(['bill', 'statement'].map((evidenceFileId) => ({ evidenceFileId, answer: 'NOT_FIR', reason: 'Papers of the bank', answersSeen: 0 }))));
  });

  it('do not include one that looks like an FIR, or that somebody answered for', async () => {
    fir = { ...fir, asked: [old('bill'), old('letter'), old('complaint', { question: 'LOOKS_LIKE_FIR' }), old('notice', { question: 'DISAGREES', answers: [said('NOT_FIR')] })] };
    show(<FirPanel caseId="case-1" />);
    const names = within(await list()).getAllByRole('checkbox').map((box) => (box as HTMLInputElement).labels![0]!.textContent!.trim());
    expect(names).toEqual(['All 2', 'bill.pdf', 'letter.pdf']);
  });

  it('say which one was not saved, and save the others', async () => {
    fir = { ...fir, asked: [old('bill'), old('letter')] };
    const answered = api.POST.getMockImplementation()!;
    api.POST.mockImplementation(async (path: string, options: never) =>
      (options as { body?: { evidenceFileId: string } }).body?.evidenceFileId === 'bill'
        ? { error: { message: 'Another officer answered in the meantime. Read that answer first.' }, response: { status: 409 } }
        : answered(path, options));
    show(<FirPanel caseId="case-1" />);
    const form = within(await list());
    fireEvent.click(form.getByRole('checkbox', { name: 'All 2' }));
    fireEvent.change(form.getByLabelText('Why these papers are not an FIR'), { target: { value: 'Bills' + ' of a shop' } });
    fireEvent.click(form.getByRole('button', { name: 'Say that 2 are not an FIR' }));
    expect(await form.findByRole('alert')).toHaveTextContent('Not saved for 1:bill.pdf: Another officer answered in the meantime.');
    expect(answers().map((body) => body.evidenceFileId)).toEqual(['bill', 'letter']);
  });

  it('are asked about one by one when there is only one, or for somebody who may not answer', async () => {
    fir = { ...fir, asked: [old('bill')] };
    show(<FirPanel caseId="case-1" />);
    await screen.findByRole('list', { name: 'Files an officer is asked about' });
    expect(screen.queryByRole('form', { name: 'Papers that are not an FIR' })).toBeNull();
  });
});
