import { parseTrustScores, type TrustScores } from '../../../apps/studio/src/trust-score-response.js';

export type { TrustScores } from '../../../apps/studio/src/trust-score-response.js';

/** Errors omit endpoint URLs, upstream bodies and transport error messages. */
export class AgentopiaError extends Error {
  readonly statusCode: number | undefined;
  constructor(message: string, options: { statusCode?: number } = {}) {
    super(message);
    this.name = 'AgentopiaError';
    this.statusCode = options.statusCode;
  }
}

export class RateLimitError extends AgentopiaError {
  /** Seconds to wait, or null if Retry-After is absent or invalid. */
  readonly retryAfter: number | null;
  constructor(retryAfter: number | null) {
    super('Agentopia is busy. Retry after the indicated delay.', { statusCode: 429 });
    this.name = 'RateLimitError';
    this.retryAfter = retryAfter;
  }
}

export class Assessment {
  constructor(readonly scores: TrustScores) {}
  get mode(): TrustScores['mode'] { return this.scores.mode; }
  get score(): number | null { return this.scores.score; }
  get dimensions(): TrustScores['dimensions'] { return this.scores.dimensions; }
  toJSON(): { static: number | null } | { static_plus_dynamic: number | null } {
    return this.mode === 'combined' ? { static_plus_dynamic: this.score } : { static: this.score };
  }
}

export interface AgentopiaOptions {
  baseUrl?: string;
  maxConcurrency?: number;
  /** Milliseconds per request, after acquiring a concurrency slot. Default: 150000. */
  timeoutMs?: number;
  /** Optional fetch implementation for custom transports or testing. */
  fetch?: typeof globalThis.fetch;
}

const MAX_RESPONSE_BYTES = 512 * 1024;
const cancelled = () => new DOMException('Assessment cancelled.', 'AbortError');

function url(value: string, endpoint: boolean): string {
  try {
    if (typeof value !== 'string' || /\s/u.test(value) || value.includes('#') || (endpoint && value.length > 2048)) throw new Error();
    const parsed = new URL(value);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname);
    if (!/^https?:\/\//iu.test(value) || !parsed.hostname || parsed.username || parsed.password || parsed.port === '0'
      || (parsed.protocol !== 'https:' && !(!endpoint && local && parsed.protocol === 'http:'))
      || (!endpoint && value.includes('?'))) throw new Error();
    return endpoint ? parsed.href : parsed.href.replace(/\/+$/u, '');
  } catch {
    throw new TypeError('Use an HTTPS URL without embedded credentials or a fragment.');
  }
}

function retryAfter(value: string | null): number | null {
  if (!value?.trim()) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, (date - Date.now()) / 1000) : null;
}

/** Async, score-only hosted client. Assessment POSTs are never retried. */
export class Agentopia {
  private readonly baseUrl: string;
  private readonly maxConcurrency: number;
  private readonly timeoutMs: number;
  private readonly fetcher: typeof globalThis.fetch;
  private active = 0;
  private readonly queue: (() => void)[] = [];

  constructor(options: AgentopiaOptions = {}) {
    this.baseUrl = url(options.baseUrl ?? 'https://agentopia.hanhanwu.com', false);
    this.maxConcurrency = options.maxConcurrency ?? 2;
    this.timeoutMs = options.timeoutMs ?? 150_000;
    if (!Number.isInteger(this.maxConcurrency) || this.maxConcurrency < 1) throw new TypeError('maxConcurrency must be a positive integer.');
    if (!Number.isFinite(this.timeoutMs) || this.timeoutMs <= 0 || this.timeoutMs > 2_147_483_647) throw new TypeError('timeoutMs must be between 0 and 2147483647 milliseconds, exclusive of 0.');
    this.fetcher = options.fetch ?? globalThis.fetch;
    if (typeof this.fetcher !== 'function') throw new TypeError('A fetch implementation is required.');
  }

  private async acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) throw cancelled();
    if (this.active < this.maxConcurrency) { this.active++; return; }
    await new Promise<void>((resolve, reject) => {
      const start = () => { signal?.removeEventListener('abort', abort); resolve(); };
      const abort = () => {
        const position = this.queue.indexOf(start);
        if (position !== -1) this.queue.splice(position, 1);
        reject(cancelled());
      };
      this.queue.push(start);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }

  private release(): void {
    const next = this.queue.shift();
    if (next) next(); else this.active--;
  }

  /** One assessment returns the backend-selected score; null scores remain null. */
  async assess(endpoint: string, options: { signal?: AbortSignal } = {}): Promise<Assessment> {
    endpoint = url(endpoint, true);
    await this.acquire(options.signal);
    const controller = new AbortController();
    const abort = () => controller.abort();
    options.signal?.addEventListener('abort', abort, { once: true });
    if (options.signal?.aborted) controller.abort();
    const timer = setTimeout(abort, this.timeoutMs);
    let onAbort: () => void = () => {};
    try {
      const interrupted = new Promise<never>((_, reject) => {
        onAbort = () => reject(options.signal?.aborted ? cancelled()
          : new AgentopiaError('Assessment connection failed or timed out; submission was not retried.'));
        controller.signal.addEventListener('abort', onAbort, { once: true });
        if (controller.signal.aborted) onAbort();
      });
      const scores = await Promise.race([this.request(endpoint, controller.signal), interrupted]);
      return new Assessment(scores);
    } catch (error) {
      if (options.signal?.aborted) throw cancelled();
      if (error instanceof AgentopiaError) throw error;
      throw new AgentopiaError('Assessment connection failed or timed out; submission was not retried.');
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', abort);
      controller.signal.removeEventListener('abort', onAbort);
      controller.abort();
      this.release();
    }
  }

  private async request(endpoint: string, signal: AbortSignal): Promise<TrustScores> {
    if (signal.aborted) throw cancelled();
    const response = await this.fetcher(`${this.baseUrl}/api/trust-score/v1/scores`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ type: 'mcp', identifier: endpoint }),
      redirect: 'error', credentials: 'omit', signal,
    });
    const discard = () => { void response.body?.cancel().catch(() => {}); };
    if (signal.aborted) { discard(); throw cancelled(); }
    if (response.status === 429) { discard(); throw new RateLimitError(retryAfter(response.headers.get('Retry-After'))); }
    if (response.status !== 200) { discard(); throw new AgentopiaError('Assessment request failed.', { statusCode: response.status }); }
    if (response.headers.get('Content-Type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
      discard(); throw new AgentopiaError('The service did not return JSON.');
    }
    if (!response.body) throw new AgentopiaError('The service returned an invalid score response.');
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let length = 0;
    let completed = false;
    const cancelRead = () => { void reader.cancel().catch(() => {}); };
    signal.addEventListener('abort', cancelRead, { once: true });
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (signal.aborted) throw cancelled();
        if (done) { completed = true; break; }
        length += value.byteLength;
        if (length > MAX_RESPONSE_BYTES) throw new AgentopiaError('Response exceeded the size limit.');
        chunks.push(value);
      }
    } finally {
      signal.removeEventListener('abort', cancelRead);
      if (!completed) cancelRead();
      reader.releaseLock();
    }
    const raw = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { raw.set(chunk, offset); offset += chunk.byteLength; }
    try {
      const scores = parseTrustScores(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)));
      if (scores.subject.endpoint !== endpoint) throw new Error();
      return scores;
    } catch {
      throw new AgentopiaError('The service returned an invalid score response.');
    }
  }
}
