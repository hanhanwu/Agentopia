import { describe, expect, it, vi } from 'vitest';
import { Agentopia, AgentopiaError, RateLimitError } from '../src/index.ts';
import { scoreFixture } from '../../../apps/studio/src/trust-scores.fixture.ts';

const endpoint = 'https://example.com/mcp';
const response = (data: unknown = scoreFixture()) => Response.json(data);
const clientWith = (fetcher: typeof fetch) => new Agentopia({ fetch: fetcher });

describe('TypeScript SDK', () => {
  it('submits once to the score-only route and returns one selected score', async () => {
    const fetcher = vi.fn<typeof fetch>(async () => response());
    const assessment = await clientWith(fetcher).assess(endpoint);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://agentopia.hanhanwu.com/api/trust-score/v1/scores', expect.objectContaining({
      method: 'POST', body: JSON.stringify({ type: 'mcp', identifier: endpoint }), redirect: 'error', credentials: 'omit',
    }));
    expect(assessment.scores).toEqual(scoreFixture());
    expect(assessment.toJSON()).toEqual({ static: 60 });
    expect(JSON.parse(JSON.stringify(assessment))).toEqual(assessment.toJSON());
  });

  it('preserves nulls and strips unknown data using the shared contract', async () => {
    const data = scoreFixture();
    Object.assign(data, { private: 'SECRET' });
    Object.assign(data, { score: null });
    Object.assign(data.dimensions.security, { score: null, private: 'SECRET' });
    const assessment = await clientWith(async () => response(data)).assess(endpoint);
    expect(assessment.score).toBeNull();
    expect(assessment.dimensions.security.score).toBeNull();
    expect(JSON.stringify(assessment.scores)).not.toContain('SECRET');
  });

  it.each([0, 71.8, null])('returns only the combined score %s selected by the backend', async score => {
    const data = scoreFixture();
    data.mode = 'combined'; Object.assign(data, {score});
    data.dimensions.connection.dynamic_status = 'partial';
    const result = await clientWith(async () => response(data)).assess(endpoint);
    expect(result.mode).toBe('combined');
    expect(result.score).toBe(score);
    expect(result.toJSON()).toEqual({static_plus_dynamic: score});
    expect(result).not.toHaveProperty('static');
    expect(result.scores).not.toHaveProperty('modes');
  });

  it('rejects invalid response identities, versions, timestamps, scores and evidence states', async () => {
    const cases = [
      (d: ReturnType<typeof scoreFixture>) => { d.subject.endpoint = 'https://other.example/'; },
      (d: ReturnType<typeof scoreFixture>) => { d.schema_version = 'old'; },
      (d: ReturnType<typeof scoreFixture>) => { d.scoring_version = 'old'; },
      (d: ReturnType<typeof scoreFixture>) => { d.assessed_at = 'yesterday'; },
      (d: ReturnType<typeof scoreFixture>) => { Object.assign(d, { score: true }); },
      (d: ReturnType<typeof scoreFixture>) => { d.score = 101; },
      (d: ReturnType<typeof scoreFixture>) => { d.dimensions.connection.dynamic_status = 'invented'; },
      (d: ReturnType<typeof scoreFixture>) => {
        Object.assign(d.dimensions.connection, { score: null });
        Object.assign(d.dimensions.security, { score: null });
      },
    ];
    for (const mutate of cases) {
      const data = scoreFixture(); mutate(data);
      await expect(clientWith(async () => response(data)).assess(endpoint)).rejects.toThrow('invalid score response');
    }
  });

  it('canonicalizes endpoint identity using URL semantics', async () => {
    const fetcher = vi.fn<typeof fetch>(async (_, options) => {
      const data = scoreFixture(); data.subject.endpoint = 'https://example.com/';
      expect(JSON.parse(String(options?.body)).identifier).toBe(data.subject.endpoint);
      return response(data);
    });
    expect((await clientWith(fetcher).assess('https://EXAMPLE.COM:443')).scores.subject.endpoint).toBe('https://example.com/');
  });

  it('rejects invalid inputs without sending a request', async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const input of ['http://example.com', 'file:///tmp/a', 'https://user:SECRET@example.com', 'https://example.com/#SECRET', 'https://example.com/#', 'https://example.com:0', 'https://example.com/ space', 'https:example.com', 'https://example.com/' + 'x'.repeat(2048)]) {
      await expect(clientWith(fetcher).assess(input)).rejects.toBeInstanceOf(TypeError);
    }
    for (const maxConcurrency of [0, -1, 1.5, NaN]) expect(() => new Agentopia({ maxConcurrency })).toThrow(TypeError);
    for (const timeoutMs of [0, -1, Infinity, NaN, 2 ** 31]) expect(() => new Agentopia({ timeoutMs })).toThrow(TypeError);
    for (const baseUrl of ['http://remote.example', 'https://example.com/?secret', 'https://u:SECRET@example.com']) expect(() => new Agentopia({ baseUrl })).toThrow(TypeError);
    expect(() => new Agentopia({ baseUrl: 'http://127.0.0.1:8678' })).not.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('reports rate-limit delays without retries or upstream secrets', async () => {
    for (const [header, expected] of [['3', 3], ['-1', 0], ['garbage', null], ['', null], ['Infinity', null]] as const) {
      const fetcher = vi.fn<typeof fetch>(async () => new Response('SECRET', { status: 429, headers: { 'Retry-After': header } }));
      const error = await clientWith(fetcher).assess(endpoint).catch(e => e);
      expect(error).toBeInstanceOf(RateLimitError);
      expect(error.statusCode).toBe(429); expect(error.retryAfter).toBe(expected);
      expect(String(error)).not.toContain('SECRET'); expect(fetcher).toHaveBeenCalledTimes(1);
    }
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-12-02T12:00:00Z'));
      const error = await clientWith(async () => new Response(null, { status: 429, headers: { 'Retry-After': 'Wed, 02 Dec 2026 12:00:05 GMT' } })).assess(endpoint).catch(e => e);
      expect(error.retryAfter).toBe(5);
    } finally { vi.useRealTimers(); }
  });

  it('bounds streaming bytes and cancels oversized or failed readers', async () => {
    for (const mode of ['oversize', 'failed'] as const) {
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const cancel = vi.fn();
      const stream = new ReadableStream<Uint8Array>({ start(c) { controller = c; }, cancel });
      const result = clientWith(async () => new Response(stream, { headers: { 'Content-Type': 'application/json' } })).assess(endpoint);
      if (mode === 'oversize') controller.enqueue(new Uint8Array(512 * 1024 + 1));
      else controller.error(new Error('SECRET'));
      await expect(result).rejects.toBeInstanceOf(AgentopiaError);
      expect(stream.locked).toBe(false);
      if (mode === 'oversize') expect(cancel).toHaveBeenCalledTimes(1);
    }
  });

  it('accepts the byte limit exactly and decodes split UTF-8 chunks', async () => {
    const data = Object.assign(scoreFixture(), { extra: '🍀' });
    const encoded = new TextEncoder().encode(JSON.stringify(data));
    const padded = new Uint8Array(512 * 1024).fill(32); padded.set(encoded);
    const stream = new ReadableStream<Uint8Array>({ start(c) {
      for (let i = 0; i < padded.length; i += 97) c.enqueue(padded.slice(i, i + 97));
      c.close();
    } });
    const result = await clientWith(async () => new Response(stream, { headers: { 'Content-Type': 'application/json; charset=utf-8' } })).assess(endpoint);
    expect(result.score).toBe(60);
  });

  it('rejects redirects, HTTP failures, non-JSON and invalid JSON without exposing bodies', async () => {
    for (const make of [
      () => new Response('SECRET', { status: 302, headers: { Location: 'https://elsewhere.example' } }),
      () => new Response('SECRET', { status: 503 }),
      () => new Response('SECRET', { headers: { 'Content-Type': 'text/html' } }),
      () => new Response('SECRET', { headers: { 'Content-Type': 'application/json' } }),
      () => new Response(null, { headers: { 'Content-Type': 'application/json' } }),
    ]) {
      const fetcher = vi.fn<typeof fetch>(async () => make());
      const error = await clientWith(fetcher).assess(endpoint).catch(e => e);
      expect(error).toBeInstanceOf(AgentopiaError);
      expect(String(error)).not.toContain('SECRET'); expect(fetcher).toHaveBeenCalledTimes(1);
    }
    const fetcher = vi.fn<typeof fetch>(async () => { throw new Error('SECRET'); });
    await expect(clientWith(fetcher).assess(endpoint)).rejects.toThrow('submission was not retried');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('times out a stalled response, cancels reading and releases its concurrency slot', async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({ cancel });
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(stream, { headers: { 'Content-Type': 'application/json' } }))
      .mockImplementation(async () => response());
    const client = new Agentopia({ fetch: fetcher, timeoutMs: 20, maxConcurrency: 1 });
    await expect(client.assess(endpoint)).rejects.toThrow('timed out');
    expect(cancel).toHaveBeenCalledTimes(1); expect(stream.locked).toBe(false);
    expect((await client.assess(endpoint)).score).toBe(60);
  });

  it('bounds concurrency and removes cancelled queued requests', async () => {
    let active = 0, peak = 0;
    const fetcher = vi.fn<typeof fetch>(async () => {
      active++; peak = Math.max(peak, active);
      await new Promise(resolve => setTimeout(resolve, 5)); active--;
      return response();
    });
    const client = new Agentopia({ fetch: fetcher, maxConcurrency: 2 });
    const work = Array.from({ length: 5 }, () => client.assess(endpoint));
    const controller = new AbortController();
    const queued = client.assess(endpoint, { signal: controller.signal });
    controller.abort('SECRET');
    await expect(queued).rejects.toMatchObject({ name: 'AbortError' });
    expect(await Promise.all(work)).toHaveLength(5); expect(peak).toBe(2);
    expect(fetcher).toHaveBeenCalledTimes(5);
  });

  it('cancels an active request and accepts subsequent work', async () => {
    const fetcher = vi.fn<typeof fetch>().mockImplementationOnce(async () => new Promise(() => {}))
      .mockImplementation(async () => response());
    const client = new Agentopia({ fetch: fetcher, maxConcurrency: 1 });
    const controller = new AbortController();
    const work = client.assess(endpoint, { signal: controller.signal });
    await Promise.resolve(); controller.abort('SECRET');
    await expect(work).rejects.toMatchObject({ name: 'AbortError' });
    expect((await client.assess(endpoint)).score).toBe(60);
    await expect(client.assess(endpoint, { signal: AbortSignal.abort() })).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});
