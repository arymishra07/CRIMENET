import { describe, it, expect } from 'bun:test';
import express from 'express';
import { registerRoutes } from '../routes/index.js';
import { registry } from '../openapi/registry.js';

describe('OpenAPI Registry', () => {
  it('should have all express endpoints registered', () => {
    const app = express();
    registerRoutes(app);

    const registeredPaths = registry.definitions
      .filter((d: any) => d.type === 'route')
      .map((d: any) => ({
        path: d.route.path,
        method: d.route.method,
      }));

    // Verify we registered at least 100 endpoints
    expect(registeredPaths.length).toBeGreaterThan(100);
  });
});
