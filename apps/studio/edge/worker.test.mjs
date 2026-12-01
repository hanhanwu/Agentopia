import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from './worker.mjs';

const origin = 'https://agentopia.example';
const assessment = '/api/trust-score/v1';
function environment() {
  return {
    ASSETS: { fetch: vi.fn(() => new Response('Studio')) },
    STUDIO_WRITES: { limit: vi.fn(async () => ({ success: true })) },
    STUDIO_EXPORTS: { limit: vi.fn(async () => ({ success: true })) },
    AGENTOPIA_EDGE_TOKEN: 'edge-test-secret',
    AGENTOPIA_STUDIO_ORIGIN: 'https://studio.example',
  };
}
const post = (path = assessment, options = {}) => new Request(`${origin}${path}`, {
  method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: '{}', ...options,
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('Cloudflare Studio boundary', () => {
  it('rate limits score-only submissions and forwards Retry-After without caller credentials', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('ok')).mockResolvedValueOnce(new Response('{}', {
      status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '3' },
    }));
    vi.stubGlobal('fetch', fetcher);
    const env = environment();
    const res = await worker.fetch(post(`${assessment}/scores`, {
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer caller-secret' },
    }), env);
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('3');
    expect(env.STUDIO_WRITES.limit).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[1][0]).toBe(`https://studio.example${assessment}/scores`);
    expect(fetcher.mock.calls[1][1].headers.get('Authorization')).toBe('Bearer edge-test-secret');
    env.STUDIO_WRITES.limit.mockResolvedValue({ success: false });
    const limited = await worker.fetch(post(`${assessment}/scores`), env);
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBe('2');
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
  it('serves static assets and rejects unknown API routes without an upstream request', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    const env = environment();
    expect(await (await worker.fetch(new Request(origin), env)).text()).toBe('Studio');
    expect((await worker.fetch(post('/api/obsolete'), env)).status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('rejects cross-site submissions and applies the export limiter separately', async () => {
    const env = environment();
    expect((await worker.fetch(post(assessment, { headers: { Origin: 'https://other.example' } }), env)).status).toBe(403);
    env.STUDIO_EXPORTS.limit.mockResolvedValue({ success: false });
    expect((await worker.fetch(post('/api/portable'), env)).status).toBe(429);
    expect(env.STUDIO_WRITES.limit).not.toHaveBeenCalled();
  });

  it('wakes Studio once before forwarding a submission and releases only public response headers', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce(new Response('ok')).mockResolvedValueOnce(new Response('{}', {
      headers: { 'Content-Type': 'application/json', 'Set-Cookie': 'private', 'X-Private': 'internal' },
    }));
    vi.stubGlobal('fetch', fetcher);
    const res = await worker.fetch(post(), environment());
    expect(res.status).toBe(200);
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['https://studio.example/healthz', `https://studio.example${assessment}`]);
    const init = fetcher.mock.calls[1][1];
    expect(init.headers.get('Authorization')).toBe('Bearer edge-test-secret');
    expect(init.headers.has('Origin')).toBe(false);
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    expect(res.headers.has('Set-Cookie')).toBe(false);
    expect(res.headers.has('X-Private')).toBe(false);
  });

  it('preserves the public PDF format marker without releasing private headers', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('%PDF-example', {
      headers: { 'Content-Type': 'application/pdf', 'X-Agentopia-PDF-Format': 'dimensions-v23', 'X-Private': 'internal' },
    })));
    const res = await worker.fetch(post(`${assessment}/pdf`), environment());
    expect(res.headers.get('X-Agentopia-PDF-Format')).toBe('dimensions-v23');
    expect(res.headers.has('X-Private')).toBe(false);
  });

  it('keeps malformed or insecure origin settings inside the JSON error boundary', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    for (const value of ['not a URL', 'http://studio.example', 'https://user:secret@studio.example', 'https://studio.example/private', 'https://studio.example?secret=value']) {
      const res = await worker.fetch(post(), { ...environment(), AGENTOPIA_STUDIO_ORIGIN: value });
      expect(res.status).toBe(503);
      expect(await res.text()).not.toContain(value);
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('cancels the upstream operation when the caller disconnects', async () => {
    const controller = new AbortController();
    let upstreamSignal;
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.stubGlobal('fetch', vi.fn(async (_url, init) => {
      upstreamSignal = init.signal;
      controller.abort();
      init.signal.throwIfAborted();
    }));
    expect((await worker.fetch(post(`${assessment}/chat`, { signal: controller.signal }), environment())).status).toBe(502);
    expect(upstreamSignal.aborted).toBe(true);
  });

  it('bounds an unresponsive upstream and never follows its redirects', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const upstream = new AbortController();
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(upstream.signal);
    vi.stubGlobal('fetch', vi.fn((_url, { signal }) => new Promise((_resolve, reject) => {
      if (signal.aborted) { reject(signal.reason); return; }
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    })));
    const pending = worker.fetch(post(`${assessment}/chat`), environment());
    upstream.abort();
    expect((await pending).status).toBe(502);
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'https://other.example' } })));
    expect((await worker.fetch(post(`${assessment}/chat`), environment())).status).toBe(502);
  });

  it('provides a bounded demo MCP endpoint without contacting the scorer', async () => {
    const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
    const res = await worker.fetch(post('/demo-mcp', { body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' }) }), environment());
    expect((await res.json()).result.serverInfo.name).toBe('Agentopia demo endpoint');
    expect((await worker.fetch(post('/demo-mcp', { body: ' '.repeat(8193) }), environment())).status).toBe(413);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
