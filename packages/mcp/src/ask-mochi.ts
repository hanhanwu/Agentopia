import { createHash } from 'node:crypto';
import { AgentopiaError, RateLimitError } from 'agentopia-trust-sdk';
import { failureDetails, type Diagnostic, type Tool } from './diagnostics.js';
import { TRUST_API } from './public-contract/trust-contract.js';
import { isOpaqueReference, parseChatRequest, parseChatResponse, type ChatRequest } from './public-contract/mochi-contract.js';
import { fetchTrustReport } from './public-contract/trust-score.js';
import { websiteTransport } from './website-transport.js';

export function mochiEndpointKey(endpoint: string): string {
  return createHash('sha256').update(endpoint).digest('hex').slice(0, 32);
}

export function mochiReference(tool: Tool, endpointKey: string, id: string): string {
  return `${tool}.${endpointKey}.${id}`;
}

export function parseMochiReference(value: string): { id: string; tool?: Tool; endpointKey?: string } | undefined {
  const [tool, endpointKey, id, extra] = value.split('.');
  if (endpointKey === undefined) return isOpaqueReference(value) ? { id: value } : undefined;
  if ((tool === 'get_trust_score' || tool === '3_dimensional_analysis') && /^[a-f0-9]{32}$/u.test(endpointKey)
      && isOpaqueReference(id) && extra === undefined) return { id, tool, endpointKey };
  return undefined;
}

async function requestMochi(body: ChatRequest, signal: AbortSignal, transport: typeof fetch) {
  signal.throwIfAborted();
  const response = await transport(TRUST_API.chat, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(parseChatRequest(body)), signal,
  });
  return parseChatResponse(await response.json());
}

export async function answerWithMochi(
  { endpoint, endpointKey, assessment_id, session_id, question }: {
    endpoint?: string; endpointKey?: string; assessment_id?: string; session_id?: string; question: string;
  }, signal: AbortSignal, fetcher: typeof fetch, tool: Tool, diagnostic?: Diagnostic,
) {
  const transport = websiteTransport(fetcher);
  const deadline = (ms: number) => AbortSignal.any([signal, AbortSignal.timeout(ms)]);
  let requestSignal = signal;
  let phase: 'assessment' | 'chat_session' | 'chat_reply' = 'assessment';
  diagnostic?.('tool_started', { tool });
  try {
    signal.throwIfAborted();
    let exportId = assessment_id;
    if (endpoint !== undefined) {
      requestSignal = deadline(120_000);
      const report = await fetchTrustReport(endpoint, requestSignal, true, transport);
      requestSignal.throwIfAborted();
      if (report.subject.endpoint !== endpoint) throw new Error('Mismatched assessment endpoint.');
      exportId = report.export_id;
    }
    requestSignal = deadline(35_000);
    let session = session_id;
    if (exportId !== undefined) {
      phase = 'chat_session';
      session = (await requestMochi({ export_id: exportId }, requestSignal, transport)).session_id;
    }
    phase = 'chat_reply';
    if (session === undefined) throw new Error('Missing conversation reference.');
    const result = await requestMochi({ session_id: session, message: question }, requestSignal, transport);
    requestSignal.throwIfAborted();
    if (result.session_id !== session) throw new Error('Mismatched conversation.');
    diagnostic?.('tool_completed', { tool });
    const sessionId = endpointKey ? mochiReference(tool, endpointKey, result.session_id) : result.session_id;
    return { content: [{ type: 'text' as const, text: result.reply }], structuredContent: { reply: result.reply, session_id: sessionId } };
  } catch (error) {
    const failure = failureDetails(error, requestSignal);
    diagnostic?.('tool_failed', { tool, phase, ...failure });
    const message = error instanceof RateLimitError
      ? 'Agentopia is busy or this conversation has reached its limit. Try again later or start a new conversation if the limit persists.'
      : error instanceof AgentopiaError && error.statusCode === 410 && phase !== 'assessment'
        ? 'This Mochi assessment or conversation has expired. Use the endpoint to start again.'
        : failure.reason === 'timeout' ? 'The Mochi request timed out.'
        : phase === 'assessment' ? 'The assessment for Mochi could not be completed.'
        : 'Mochi could not reply. Try again.';
    return { isError: true, content: [{ type: 'text' as const, text: message }] };
  }
}
