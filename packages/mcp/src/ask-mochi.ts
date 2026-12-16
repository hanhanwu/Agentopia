import { TRUST_API } from './public-contract/trust-contract.js';
import { parseChatRequest, parseChatResponse, type ChatRequest } from './public-contract/mochi-contract.js';

export async function requestMochi(body: ChatRequest, signal: AbortSignal, transport: typeof fetch) {
  signal.throwIfAborted();
  const response = await transport(TRUST_API.chat, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(parseChatRequest(body)), signal,
  });
  return parseChatResponse(await response.json());
}
