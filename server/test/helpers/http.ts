/**
 * Mounts one router on a throwaway Express app so a test can call it over HTTP.
 * Call `mock.module` for the database and Better Auth before importing the router.
 */
import express, { type Router } from 'express';
import { errorHandler } from '../../src/middleware/error-handler.middleware.js';

export interface TestServer {
  url: string;
  close(): void;
}

export function serve(mounts: Array<[string, Router]>): TestServer {
  const app = express();
  app.use(express.json());
  for (const [path, router] of mounts) app.use(path, router);
  app.use(errorHandler);
  const server = app.listen(0, '127.0.0.1');
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { url: `http://127.0.0.1:${port}`, close: () => void server.close() };
}

/** Someone who has signed in and just given a second-factor code. */
export function fakeSession(user: { id: string; role: string; policeStationId?: string }) {
  const now = new Date();
  return {
    user: { twoFactorEnabled: true, ...user },
    session: { id: `session-${user.id}`, createdAt: now, updatedAt: now, twoFactorVerifiedAt: now },
  };
}
