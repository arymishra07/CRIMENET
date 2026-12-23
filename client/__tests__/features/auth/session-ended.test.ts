import { describe, expect, it } from 'vitest';
import { NextRequest } from 'next/server';
import { proxy } from '@/proxy';

/** A browser keeps the cookie after the server has ended the session. */
const withCookie = (path: string) =>
  new NextRequest(`http://localhost:3000${path}`, { headers: { cookie: 'crimenet.session_token=ended' } });

const redirectOf = (path: string) => proxy(withCookie(path)).headers.get('location');

describe('the sign-in page after a session has ended', () => {
  it('opens when the API has said the session is over, so the two do not send each other round', () => {
    expect(redirectOf('/login?expired=1&callbackUrl=%2Fcases')).toBeNull();
  });

  it('still sends a signed-in visitor to their work', () => {
    expect(redirectOf('/login')).toBe('http://localhost:3000/home');
  });
});
