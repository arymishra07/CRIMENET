// @ts-nocheck
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react-hooks'; // We don't have RTL, let's just mock useMutation directly

// Since we are not in a React environment with RTL, let's mock react-query 
// and directly test the mutationFn
const mockFetch = vi.fn(() => Promise.resolve({ ok: true, json: () => Promise.resolve({}) }));
globalThis.fetch = mockFetch as any;

let mutationFnStore: any = {};

vi.mock('@tanstack/react-query', () => ({
  useMutation: (opts: any) => {
    if (opts.mutationFn.toString().includes('resume')) {
        mutationFnStore.resume = opts.mutationFn;
    } else {
        mutationFnStore.chat = opts.mutationFn;
    }
    return {
      mutate: (arg: any) => opts.onSuccess({}, arg),
      isPending: false
    };
  }
}));

import { useAgentChat } from './use-agent-chat';
import * as React from 'react';

// A minimal test renderer approach without RTL:
const HookWrapper = () => {
    useAgentChat('case-1');
    return null;
};

import { renderToString } from 'react-dom/server';

describe('useAgentChat Hook Logic', () => {
    beforeEach(() => {
        mockFetch.mockClear();
        mutationFnStore = {};
    });

    it('sends correct payload to resume endpoint on approve', async () => {
        // Run the hook to initialize the mutations
        renderToString(<HookWrapper />);
        
        expect(mutationFnStore.resume).toBeDefined();

        await mutationFnStore.resume('approve');

        expect(mockFetch).toHaveBeenCalledTimes(1);
        const args = mockFetch.mock.calls[0];
        
        const url = args[0] as string;
        const options = args[1] as any;
        
        expect(url).toMatch(/\/api\/nl-query\/chat\/[a-f0-9-]+\/resume/);
        expect(options.method).toBe('POST');
        expect(JSON.parse(options.body)).toEqual({ decision: 'approve' });
    });
    
    it('sends correct payload to chat endpoint on send', async () => {
        renderToString(<HookWrapper />);
        
        expect(mutationFnStore.chat).toBeDefined();

        const fakeFile = new File([''], 'test.csv', { type: 'text/csv' });
        await mutationFnStore.chat({ question: 'hello', file: fakeFile });

        expect(mockFetch).toHaveBeenCalledTimes(1);
        const args = mockFetch.mock.calls[0];
        
        const url = args[0] as string;
        const options = args[1] as any;
        
        expect(url).toBe('/api/nl-query/chat');
        expect(options.method).toBe('POST');
        expect(options.body).toBeInstanceOf(FormData);
        expect(options.body.get('question')).toBe('hello');
        expect(options.body.get('file')).toBeInstanceOf(File);
        expect(options.body.get('caseId')).toBe('case-1');
    });
});
