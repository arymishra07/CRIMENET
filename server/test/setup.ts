import { mock } from 'bun:test';

const originalFetch = globalThis.fetch;
globalThis.fetch = mock((async (url: string | URL | Request, options?: RequestInit) => {
  const urlString = url.toString();
  console.log("Mock fetch intercepting:", urlString);
  if (urlString.includes('api.openai.com')) {
    return new Response(JSON.stringify({
      id: 'chatcmpl-123',
      choices: [{ message: { content: 'A test image' } }]
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (!urlString.includes('localhost') && !urlString.includes('127.0.0.1')) {
    throw new Error('fetch to non-localhost url is not allowed in tests: ' + urlString);
  }
  return originalFetch(url, options);
}) as any) as any;

