import { useState, useCallback } from 'react';
import { useMutation } from '@tanstack/react-query';
import { describeChange } from '../describe-change';
import type { AskedQuestion, ChatMessage, PersonChoice } from '../types';

export type { ChatMessage, WriteProposal, AnswerSource } from '../types';

/** The server says why it refused; that sentence is what the officer needs to see. */
async function refusal(res: Response, fallback: string): Promise<Error> {
  const body = (await res.json().catch(() => null)) as { message?: string } | null;
  return new Error(body?.message || fallback);
}

function reply(message: Omit<ChatMessage, 'id' | 'role'>): ChatMessage {
  return { id: crypto.randomUUID(), role: 'agent', ...message };
}

/**
 * Roles that may not propose changes ask through POST /api/nl-query: one question at a time,
 * with no attachment and nothing to approve.
 */
async function askOnly(caseId: string, { question, personIds }: AskedQuestion) {
  const res = await fetch('/api/nl-query', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ caseId, question, ...(personIds.length > 0 ? { personIds } : {}) }),
  });
  // 409 is the server's answer to a question that reads as a change to the chart.
  if (res.status === 409) throw new Error('That asks for a change to the link chart, which your role cannot make.');
  if (!res.ok) throw await refusal(res, 'The question could not be answered.');
  return res.json();
}

export function useAgentChat(caseId: string, { readOnly = false }: { readOnly?: boolean } = {}) {
  const [threadId, setThreadId] = useState<string>(() => crypto.randomUUID());
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isAwaitingApproval, setIsAwaitingApproval] = useState(false);
  const add = (message: ChatMessage) => setMessages((prev) => [...prev, message]);

  const chatMutation = useMutation({
    mutationFn: async ({ question, file, personIds = [] }: { question: string; file?: File | null; personIds?: string[] }) => {
      if (readOnly) return askOnly(caseId, { question, personIds });
      const formData = new FormData();
      formData.append('caseId', caseId);
      formData.append('question', question);
      formData.append('threadId', threadId);
      if (personIds.length > 0) formData.append('personIds', personIds.join(','));
      if (file) formData.append('file', file);

      const res = await fetch('/api/nl-query/chat', { method: 'POST', body: formData });
      if (!res.ok) throw await refusal(res, 'The question could not be answered.');
      return res.json();
    },
    onSuccess: ({ data }, { question, personIds = [] }) => {
      if (data.pendingApproval) {
        const { proposal, proposalType, resolvedNames } = data.pendingApproval;
        if (data.canApprove === false) {
          // It now waits for someone else, so the next question starts a new conversation.
          setThreadId(crypto.randomUUID());
          add(reply({ content: `Sent for approval to a supervisor or the station head. Nothing changes until it is approved, and you cannot approve it yourself.\n\n${describeChange(proposal, resolvedNames)}` }));
          return;
        }
        add(reply({ content: '', isPendingApproval: true, proposal, proposalType, resolvedNames }));
        setIsAwaitingApproval(true);
        return;
      }
      const result = data.results?.[0];
      add(
        reply({
          content: result?.answer ?? result?.message ?? 'No answer was returned.',
          sources: data.sources ?? [],
          groundednessScore: data.groundednessScore,
          ...(data.choices?.length ? { choices: data.choices, asked: { question, personIds } } : {}),
        }),
      );
    },
    onError: (error) => add(reply({ content: (error as Error).message, isError: true })),
  });

  const resumeMutation = useMutation({
    mutationFn: async (decision: 'approve' | 'reject') => {
      const res = await fetch(`/api/nl-query/chat/${threadId}/resume`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      if (!res.ok) throw await refusal(res, `The change could not be ${decision === 'approve' ? 'approved' : 'rejected'}.`);
      return res.json();
    },
    onSuccess: (body, decision) => {
      setIsAwaitingApproval(false);
      setMessages((prev) => prev.filter((m) => !m.isPendingApproval));
      // An approval can still fail to save, and then it must not read as saved.
      const outcome = body?.data?.results?.[0];
      if (outcome?.error) return add(reply({ content: `${outcome.message} ${outcome.error}`, isError: true }));
      add(reply({ content: outcome?.message ?? (decision === 'approve' ? 'Change approved.' : 'Change rejected.') }));
    },
    // The proposal stays on screen: nothing was decided.
    onError: (error) => add(reply({ content: (error as Error).message, isError: true })),
  });

  const sendMessage = useCallback(
    (content: string, file?: File | null) => {
      if (isAwaitingApproval) return;
      const id = crypto.randomUUID();
      const attached = (state: ChatMessage['attached']) => setMessages((prev) => prev.map((m) => (m.id === id ? { ...m, attached: state } : m)));
      setMessages((prev) => [...prev, { id, role: 'user', content, attachment: file?.name }]);
      chatMutation.mutate({ question: content, file }, file ? { onSuccess: () => attached('ADDED'), onError: () => attached('LOST') } : {});
    },
    [chatMutation, isAwaitingApproval],
  );

  /** Asks the same question again, now about the person picked. */
  const choosePerson = (asked: AskedQuestion, choice: PersonChoice) => {
    if (isAwaitingApproval) return;
    setMessages((prev) => [
      ...prev.map((m) => (m.asked === asked ? { ...m, choices: undefined } : m)),
      { id: crypto.randomUUID(), role: 'user', content: choice.label },
    ]);
    chatMutation.mutate({ question: asked.question, personIds: [...asked.personIds, choice.personId] });
  };

  return {
    messages,
    sendMessage,
    choosePerson,
    isAwaitingApproval,
    isLoading: chatMutation.isPending || resumeMutation.isPending,
    approveProposal: () => resumeMutation.mutate('approve'),
    rejectProposal: () => resumeMutation.mutate('reject'),
  };
}
