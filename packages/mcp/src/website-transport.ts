import { AgentopiaError, RateLimitError } from 'agentopia-trust-sdk';

const WEBSITE = 'https://agentopia.hanhanwu.com';
const MAX_RESPONSE_BYTES = 512 * 1024;

export function websiteTransport(fetcher: typeof fetch): typeof fetch {
  return async (path, init) => {
    const response = await fetcher(new URL(String(path), WEBSITE), { ...init, redirect: 'error' });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 429) throw new RateLimitError(null);
      throw new AgentopiaError('Website request failed.', { statusCode: response.status });
    }
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Missing website response.');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_RESPONSE_BYTES) {
          await reader.cancel();
          throw new Error('Website response is too large.');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    return new Response(Buffer.concat(chunks));
  };
}
