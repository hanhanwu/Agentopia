import { AgentopiaError } from 'agentopia-trust-sdk';

type Tool = 'get_trust_score' | '3_dimensional_analysis' | 'ask_mochi';
type Details = {
  tool?: Tool;
  phase?: 'assessment' | 'explanations' | 'chat_session' | 'chat_reply';
  status?: number;
  reason?: 'cancelled' | 'timeout' | 'upstream_http' | 'request_failed';
};

export type Diagnostic = (
  event: 'tool_started' | 'tool_completed' | 'tool_failed' | 'guidance_failed' | 'adapter_busy' | 'protocol_error' | 'client_disconnected',
  details?: Details,
) => void;

export function failureDetails(error: unknown, signal: AbortSignal): Details {
  const cause = signal.aborted ? signal.reason : error;
  if (cause instanceof Error && cause.name === 'TimeoutError') return { reason: 'timeout' };
  if (signal.aborted || (cause instanceof Error && cause.name === 'AbortError')) return { reason: 'cancelled' };
  if (error instanceof AgentopiaError && error.statusCode !== undefined) {
    return { reason: 'upstream_http', status: error.statusCode };
  }
  return { reason: 'request_failed' };
}
