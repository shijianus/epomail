import { describe, it, expect, vi, beforeEach } from 'vitest';
const fakes = vi.hoisted(() => ({ fetch: vi.fn(), scheduled: vi.fn(), email: vi.fn() }));
vi.mock('../src/index.js', () => ({ default: fakes, withSecurityHeaders: response => response }));
import worker, { FreeMailRuntime, usesFreeRuntime } from '../src/free-runtime.js';

describe('opt-in Free execution boundary', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  it('keeps assets, source identity and client-edge TLS observation at the edge', () => {
    for (const pathname of ['/', '/login/', '/login/assets/index.js', '/api/version', '/api/my/transport-security']) expect(usesFreeRuntime(pathname)).toBe(false);
    for (const pathname of ['/api/init', '/api/login', '/api/email/send', '/api/email/list', '/oss/object', '/attachments/object', '/oauth/token', '/webhooks/resend']) expect(usesFreeRuntime(pathname)).toBe(true);
  });
  it('uses one fixed internal object and forwards the unchanged request with existing auth headers', async () => {
    const response = new Response('handled'); const fetch = vi.fn().mockResolvedValue(response);
    const idFromName = vi.fn().mockReturnValue('internal-id'), get = vi.fn().mockReturnValue({ fetch });
    const env = { FREE_MAIL_RUNTIME: { idFromName, get } };
    const request = new Request('https://example.com/api/login', { method: 'POST', headers: { token: 'synthetic-session' }, body: '{}' });
    expect(await worker.fetch(request, env, {})).toBe(response);
    expect(idFromName).toHaveBeenCalledWith('mail-api-v1'); expect(get).toHaveBeenCalledWith('internal-id');
    expect(fetch).toHaveBeenCalledWith(request); expect(fakes.fetch).not.toHaveBeenCalled();
  });
  it('rejects a missing binding instead of falling back to the CPU-limited path', async () => {
    const response = await worker.fetch(new Request('https://example.com/api/login'), {}, {});
    expect(response.status).toBe(503); expect(fakes.fetch).not.toHaveBeenCalled();
  });
  it('preserves the actual client request for TLS observation', async () => {
    const request = new Request('https://example.com/api/my/transport-security');
    const env = { FREE_MAIL_RUNTIME: {} }, ctx = {};
    fakes.fetch.mockResolvedValue(new Response('edge'));
    await worker.fetch(request, env, ctx);
    expect(fakes.fetch).toHaveBeenCalledWith(request, env, ctx);
  });
  it('returns a retryable private failure when the object rejects, without leaking or falling back', async () => {
    const env = { FREE_MAIL_RUNTIME: { idFromName: () => 'one', get: () => ({ fetch: vi.fn().mockRejectedValue(Error('private runtime details')) }) } };
    const response = await worker.fetch(new Request('https://example.com/api/login'), env, {});
    expect(response.status).toBe(503); expect(response.headers.get('Retry-After')).toBe('5');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.text()).not.toContain('private runtime details');
    expect(fakes.fetch).not.toHaveBeenCalled();
  });
  it('does not reimplement the application or persist credentials in the object', async () => {
    const ctx = { storage: { put: vi.fn() } }, env = {};
    const instance = { env, ctx }, request = new Request('https://example.com/api/login');
    fakes.fetch.mockResolvedValue(new Response('handled'));
    await FreeMailRuntime.prototype.fetch.call(instance, request);
    expect(fakes.fetch).toHaveBeenCalledWith(request, env, ctx); expect(ctx.storage.put).not.toHaveBeenCalled();
    expect(await FreeMailRuntime.prototype.ready.call(instance)).toEqual({ ready: true });
  });
  it('passes bounded scheduled metadata through the internal binding', async () => {
    const runScheduled = vi.fn().mockResolvedValue(undefined);
    const env = { FREE_MAIL_RUNTIME: { idFromName: () => 'one', get: () => ({ runScheduled }) } };
    await worker.scheduled({ cron: '*/5 * * * *', scheduledTime: 1, type: 'scheduled', extra: 'excluded' }, env);
    expect(runScheduled).toHaveBeenCalledWith({ cron: '*/5 * * * *', scheduledTime: 1, type: 'scheduled' });
  });
});
