import { SELF } from 'cloudflare:test';
import { describe, it, expect } from 'vitest';

describe('Worker smoke test', () => {
  it('runs in the Workers environment', () => {
    expect(1).toBe(1);
  });

  it('responds to HTTP requests', async () => {
    const response = await SELF.fetch('http://localhost/health');
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body).toEqual({ status: 'ok' });
  });
});
