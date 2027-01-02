import { describe, it, expect, vi } from 'vitest';
import { Hono } from 'hono';
import { limitRequestBody, requestBodyLimit } from '../src/security/request-body-limit.js';
import { errorHandler } from '../src/hono/hono.js';
import worker from '../src/index.js';

const app = new Hono();
app.use('*', limitRequestBody);
app.onError(errorHandler);
app.post('/my/uploadImage', async c => c.json({ file: (await c.req.formData()).get('file').name }));
app.post('*', async c => c.body(await c.req.arrayBuffer()));
const request = (path, body, headers = {}) => new Request(`https://example.com${path}`, { method: 'POST', body, headers });

describe('bounded request bodies before parsing and authentication', () => {
  it('uses route-specific ceilings without prefix lookalikes gaining larger budgets', () => {
    expect(requestBodyLimit('/login')).toBe(65536);
    expect(requestBodyLimit('/oauth/token')).toBe(65536);
    expect(requestBodyLimit('/email/send')).toBe(36 * 1024 * 1024);
    expect(requestBodyLimit('/email/send/other')).toBe(1024 * 1024);
    expect(requestBodyLimit('/my/uploadImage')).toBe(6 * 1024 * 1024);
    expect(requestBodyLimit('/setting/setBackground')).toBe(8 * 1024 * 1024);
  });
  it('preserves exact signed webhook bytes including whitespace and Unicode', async () => {
    const raw = ' { "message": "邮件 📨" }\r\n';
    const res = await app.fetch(request('/webhooks', raw));
    expect(await res.text()).toBe(raw);
  });
  it('keeps multipart boundaries and files readable downstream', async () => {
    const data = new FormData(); data.set('file', new File(['image'], 'avatar.png', { type: 'image/png' }));
    const res = await app.fetch(request('/my/uploadImage', data));
    expect(await res.json()).toEqual({ file: 'avatar.png' });
  });
  it('rejects advertised oversized bodies without pulling their stream', async () => {
    const cancel = vi.fn(), pull = vi.fn();
    const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
    const res = await app.fetch(request('/login', body, { 'content-length': '65537' }));
    expect(res.status).toBe(413); expect(pull).not.toHaveBeenCalled(); expect(cancel).not.toHaveBeenCalled();
    await body.cancel();
  });
  it('counts actual bytes even when Content-Length claims a small body', async () => {
    const res = await app.fetch(request('/login', new Uint8Array(65537), { 'content-length': '1' }));
    expect(res.status).toBe(413); expect((await res.json()).errorCode).toBe('REQUEST_BODY_TOO_LARGE');
  });
  it('stops reading unknown-length streams at the first overflow without aborting the response transport', async () => {
    const cancel = vi.fn(); let pulls = 0;
    const body = new ReadableStream({ pull(c) { pulls++; c.enqueue(new Uint8Array(16384)); }, cancel }, { highWaterMark: 0 });
    const res = await app.fetch(request('/login', body));
    expect(res.status).toBe(413); expect(pulls).toBe(5); expect(cancel).not.toHaveBeenCalled();
    await body.cancel();
  });
  it('accepts the exact byte ceiling, including tiny stream chunks', async () => {
    let remaining = 65536;
    const body = new ReadableStream({ pull(c) { if (!remaining--) c.close(); else c.enqueue(new Uint8Array([97])); } });
    const res = await app.fetch(request('/login', body));
    expect(res.status).toBe(200); expect((await res.arrayBuffer()).byteLength).toBe(65536);
  });
  it.each(['-1', '1x', '9007199254740992'])('rejects malformed length %s', async length => {
    expect((await app.fetch(request('/login', '{}', { 'content-length': length }))).status).toBe(400);
  });
  it('rejects encoded bodies explicitly instead of allowing an unbounded decode', async () => {
    expect((await app.fetch(request('/login', '{}', { 'content-encoding': 'gzip' }))).status).toBe(415);
  });
  it('classifies broken body streams without exposing their failure text', async () => {
    const res = await app.fetch(request('/login', new ReadableStream({ start(c) { c.error(Error('private stream details')); } })));
    expect(res.status).toBe(400); expect(await res.text()).not.toContain('private stream details');
  });
  it('enforces the guard on real unauthenticated login and webhook routes before storage access', async () => {
    for (const [path, size] of [['/api/login', 65537], ['/webhooks', 1048577]]) {
      const res = await worker.fetch(request(path, new Uint8Array(size)), {}, {});
      expect(res.status).toBe(413);
      expect(res.headers.get('Cache-Control')).toBe('no-store');
      expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(res.headers.get('Strict-Transport-Security')).toContain('max-age=');
    }
  });
  it('authenticates protected uploads before allocating their larger body budget', async () => {
    const pull = vi.fn(c => { c.enqueue(new Uint8Array([1])); c.close(); });
    const body = new ReadableStream({ pull }, { highWaterMark: 0 });
    try {
      const res = await worker.fetch(request('/api/email/send', body), {}, {});
      expect(res.status).toBe(401); expect(pull).not.toHaveBeenCalled();
    } finally { if (!body.locked) await body.cancel(); }
  });
});
