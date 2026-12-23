import { describe, it, expect } from 'bun:test';
import { safeFetch } from '../src/utils/fetch.js';
import { env } from '../src/env.js';

describe('Egress Control - Airgapped Mode', () => {
  it('allows fetch to allowlisted local hosts', async () => {
    let threw = false;
    try {
      await safeFetch('http://localhost:8000/api/health');
    } catch (err: any) {
      if (err.message.includes('blocked outbound call')) threw = true;
    }
    expect(threw).toBe(false);
  });

  it('blocks fetch to non-allowlisted hosts when EGRESS_MODE=airgapped', async () => {
    const originalMode = env.EGRESS_MODE;
    (env as any).EGRESS_MODE = 'airgapped';
    
    let blocked = false;
    try {
      await safeFetch('https://example.com/api');
    } catch (err: any) {
      if (err.message.includes('[Egress] airgapped – blocked outbound call to non-allowlisted host: example.com')) {
        blocked = true;
      }
    } finally {
      (env as any).EGRESS_MODE = originalMode;
    }
    
    expect(blocked).toBe(true);
  });

  it('allows fetch to explicitly allowlisted hosts from EGRESS_ALLOWLIST', async () => {
    const originalMode = env.EGRESS_MODE;
    const originalAllowlist = env.EGRESS_ALLOWLIST;
    
    (env as any).EGRESS_MODE = 'airgapped';
    (env as any).EGRESS_ALLOWLIST = 'my-internal-vllm.local,other-host.net';
    
    let threw = false;
    try {
      await safeFetch('http://my-internal-vllm.local/v1/models');
    } catch (err: any) {
      if (err.message.includes('blocked outbound call')) threw = true;
    } finally {
      (env as any).EGRESS_MODE = originalMode;
      (env as any).EGRESS_ALLOWLIST = originalAllowlist;
    }
    
    expect(threw).toBe(false);
  });
});

describe('Egress Control - Data Classification', () => {
  it('blocks SENSITIVE payload to external host when max classification is ROUTINE', async () => {
    const originalMax = env.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS;
    (env as any).EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = 'ROUTINE';
    
    let blocked = false;
    try {
      await safeFetch('https://api.openai.com/v1/chat/completions', {
        headers: {
          'X-Data-Classification': 'SENSITIVE'
        }
      });
    } catch (err: any) {
      if (err.message.includes('marked sensitive')) {
        blocked = true;
      }
    } finally {
      (env as any).EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = originalMax;
    }
    
    expect(blocked).toBe(true);
  });

  it('allows SENSITIVE payload to external host when max classification is RESTRICTED', async () => {
    const originalMax = env.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS;
    (env as any).EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = 'RESTRICTED';
    
    let threw = false;
    try {
      await safeFetch('https://api.openai.com/v1/chat/completions', {
        headers: {
          'X-Data-Classification': 'SENSITIVE'
        }
      });
    } catch (err: any) {
      if (err.statusCode === 403) {
        threw = true;
      }
    } finally {
      (env as any).EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = originalMax;
    }
    
    expect(threw).toBe(false);
  });

  it('allows SENSITIVE payload to internal host regardless of policy', async () => {
    const originalMax = env.EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS;
    (env as any).EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = 'ROUTINE';
    
    let threw = false;
    try {
      await safeFetch('http://localhost:8000/v1/chat/completions', {
        headers: {
          'X-Data-Classification': 'SENSITIVE'
        }
      });
    } catch (err: any) {
      if (err.statusCode === 403) {
        threw = true;
      }
    } finally {
      (env as any).EXTERNAL_PROVIDER_ALLOWED_CLASSIFICATIONS = originalMax;
    }
    
    expect(threw).toBe(false);
  });
});
