'use client';

import { useState, useRef } from 'react';
import { Paperclip, Send, X } from 'lucide-react';
import { useAgentChat } from '../hooks/use-agent-chat';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useCan, usePermissions } from '@/lib/hooks/use-can';
import { Answer } from './answer';
import { CitedFile } from './cited-file';
import { ProposalCard } from './proposal-card';

const ATTACHED = {
  SENT: 'Being sent with the question:',
  ADDED: 'Added to the case:',
  LOST: 'It is not known whether this file was added. Look for it in the evidence of the case:',
};

export function AgentChatPanel({ caseId }: { caseId: string }) {
  const canRead = useCan('graph', 'read', caseId);
  const canProposeWrite = useCan('graph', 'proposeWrite', caseId);
  const checking = usePermissions().isPending;
  const readOnly = !canProposeWrite;
  const canAsk = canRead || canProposeWrite;
  const { messages, sendMessage, choosePerson, isAwaitingApproval, isLoading, approveProposal, rejectProposal } = useAgentChat(caseId, { readOnly });
  const [input, setInput] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [openFile, setOpenFile] = useState<{ id: string; page: number | null } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const blocked = isAwaitingApproval || isLoading || !canAsk;

  const send = (e: React.FormEvent) => {
    e.preventDefault();
    if (!input.trim() || blocked) return;
    sendMessage(input.trim(), file);
    setInput('');
    setFile(null);
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="border-b p-4 pr-12">
        <h3 className="font-semibold">Ask about this case</h3>
        <p className="text-xs text-muted-foreground">
          Answers come only from this case&apos;s files and show where each fact was read.
          {!checking && canAsk && readOnly && ' You cannot propose changes to the graph. Each question is answered on its own.'}
        </p>
        {!checking && !canAsk && (
          <p role="alert" className="mt-2 border-l-2 border-attention pl-2 text-xs">Your role cannot ask about cases.</p>
        )}
      </div>

      <ScrollArea className="min-h-0 flex-1 p-4">
        <div className="space-y-4" aria-live="polite">
          {messages.length === 0 && canAsk && (
            <p className="mt-8 text-center text-sm text-muted-foreground">
              Try &quot;Who is named in the complaint?&quot; or &quot;Which phone numbers appear in the statements?&quot;
            </p>
          )}

          {messages.map((message) => {
            if (message.isPendingApproval) {
              return <ProposalCard key={message.id} message={message} busy={isLoading} onApprove={approveProposal} onReject={rejectProposal} />;
            }
            if (message.role === 'user') {
              return (
                <div key={message.id} className="ml-auto w-fit max-w-[85%] rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground">
                  <p className="whitespace-pre-wrap break-words">{message.content}</p>
                  {message.attachment && <p className="mt-1 text-xs opacity-80">{ATTACHED[message.attached ?? 'SENT']} {message.attachment}</p>}
                </div>
              );
            }
            if (message.isError) {
              return (
                <p key={message.id} role="alert" className="border-l-2 border-threat pl-2 text-sm">
                  {message.content}
                </p>
              );
            }
            const { asked, choices } = message;
            return (
              <div key={message.id} className="space-y-3">
                <Answer message={message} onOpenFile={(id, page) => setOpenFile({ id, page })} />
                {asked && choices && (
                  <div role="group" aria-label="Who did you mean?" className="flex flex-col items-start gap-2">
                    {choices.map((choice) => (
                      <Button
                        key={choice.personId}
                        size="sm"
                        variant="outline"
                        className="h-auto max-w-full whitespace-normal py-1.5 text-left"
                        disabled={blocked}
                        onClick={() => choosePerson(asked, choice)}
                      >
                        {choice.label}
                      </Button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {isLoading && !isAwaitingApproval && <p className="text-sm text-muted-foreground">Reading the case files…</p>}
        </div>
      </ScrollArea>

      <div className="flex flex-col gap-2 border-t p-3">
        {file && (
          <div className="flex w-fit max-w-full items-center gap-2 rounded-md bg-secondary p-2 text-xs text-secondary-foreground">
            <Paperclip className="h-3 w-3 shrink-0" />
            <span className="truncate">{file.name} will be added to the case</span>
            <button type="button" aria-label="Remove attached file" onClick={() => setFile(null)} className="rounded p-1 hover:bg-muted">
              <X className="h-3 w-3" />
            </button>
          </div>
        )}
        <form onSubmit={send} className="flex gap-2">
          {canProposeWrite && (
            <>
              <input
                type="file"
                className="hidden"
                ref={fileInput}
                accept=".pdf,.docx,.xlsx,.csv,.txt,.json,image/*,audio/*,video/*"
                onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              />
              <Button type="button" variant="outline" size="icon" aria-label="Attach a file" onClick={() => fileInput.current?.click()} disabled={blocked}>
                <Paperclip className="h-4 w-4" />
              </Button>
            </>
          )}
          <Input
            aria-label="Your question"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={isAwaitingApproval ? 'Decide on the proposed change first' : 'Ask a question about this case'}
            disabled={blocked}
            className="flex-1"
          />
          <Button type="submit" size="icon" aria-label="Send" disabled={!input.trim() || blocked}>
            <Send className="h-4 w-4" />
          </Button>
        </form>
      </div>

      {openFile && <CitedFile caseId={caseId} evidenceFileId={openFile.id} page={openFile.page} onClose={() => setOpenFile(null)} />}
    </div>
  );
}
